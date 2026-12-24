import { randomUUID } from 'node:crypto'

const fields = { colors: 'palette', apps: 'apps', items: 'todo', pairs: 'pairs' }

function fileKind(file) {
  if (file.type.startsWith('image/')) return 'gallery'
  if (file.type.startsWith('video/')) return 'video'
  return file.type === 'application/pdf' ? 'pdf' : 'file'
}

// Run inside the storage initialization transaction, before accepting requests.
export async function splitCollections(db) {
  await db.run('CREATE TABLE IF NOT EXISTS board_migrations (name TEXT PRIMARY KEY)')
  if (await db.one("SELECT 1 FROM board_migrations WHERE name = 'single-nodes'")) return
  const nodes = await db.all('SELECT * FROM nodes ORDER BY rowid')
  const files = Map.groupBy(await db.all('SELECT id, node, type, name FROM files ORDER BY rowid'), f => f.node)
  const positions = Map.groupBy(nodes, n => n.space)
  const endpoints = new Map()
  const todos = new Set(nodes.filter(n => n.type === 'todo').map(n => n.id))
  for (const node of nodes) {
    const original = JSON.parse(node.content)
    const parts = []
    for (const [key, kind] of Object.entries(fields)) {
      if (key === 'items' && node.type === 'todo') continue
      for (const [index, row] of (original[key] ?? []).entries()) {
        const type = key === 'items' && node.type === 'list' ? 'list' : kind
        const handle = row.id ?? (key === 'colors' ? 'color-' : 'pair-') + index
        parts.push({ type, handle, key, row })
      }
    }
    const media = files.get(node.id) ?? []
    const fileNode = ['gallery', 'file', 'video', 'pdf'].includes(node.type)
    if (!parts.length && !fileNode && !media.length) continue
    if (!parts.length && !fileNode) parts.push({ type: node.type })
    for (const file of media) {
      parts.push({ type: fileKind(file), file, handle: 'file:' + file.id })
    }
    if (parts.length <= 1 && (!parts.length || parts[0].type === node.type)) continue
    const occupied = positions.get(node.space)
    let offset = 0
    for (const [i, part] of parts.entries()) {
      const id = i ? randomUUID() : node.id
      if (part.handle) endpoints.set(node.id + '/' + part.handle, id)
      const value = { ...original }
      for (const key of Object.keys(fields)) delete value[key]
      if (part.key) value[part.key] = [part.row]
      if (node.type === 'todo' && !i) value.items = original.items ?? []
      if (part.file && i) {
        delete value.text
        delete value.categories
        delete value.language
      }
      if (!i) {
        await db.run('UPDATE nodes SET type = ?, content = ? WHERE id = ?', part.type, JSON.stringify(value), id)
      } else {
        let x, y
        do {
          offset++
          x = node.x + (offset % 4) * 310
          y = node.y + Math.floor(offset / 4) * 330
        } while (occupied.some(p => Math.abs(p.x - x) < 285 && Math.abs(p.y - y) < 305))
        occupied.push({ x, y })
        const title = (part.file?.name || part.row?.name || node.title + ' ' + (i + 1)).slice(0, 120)
        await db.run('INSERT INTO nodes (id, space, type, title, x, y, content) VALUES (?, ?, ?, ?, ?, ?, ?)',
          id, node.space, part.type, title, x, y, JSON.stringify(value))
        if (part.file) await db.run('UPDATE files SET node = ? WHERE id = ?', id, part.file.id)
      }
    }
  }
  // Whole-node links stay on the first item. Row links follow the original item.
  for (const link of await db.all('SELECT * FROM entry_edges')) {
    const from = endpoints.get(link.source + '/' + link.source_handle) ?? link.source
    const to = endpoints.get(link.target + '/' + link.target_handle) ?? link.target
    const sourceHandle = todos.has(link.source) ? link.source_handle : 'node'
    const targetHandle = todos.has(link.target) ? link.target_handle : 'node'
    if (sourceHandle !== 'node' || targetHandle !== 'node') {
      await db.run('UPDATE entry_edges SET id = ?, source = ?, target = ?, source_handle = ?, target_handle = ? WHERE id = ?',
        'task-' + randomUUID(), from, to, sourceHandle, targetHandle, link.id)
      continue
    }
    await db.run('INSERT INTO edges (id, space, source, target) VALUES (?, ?, ?, ?) ON CONFLICT (space, source, target) DO NOTHING',
      link.id, link.space, from, to)
    await db.run('DELETE FROM entry_edges WHERE id = ?', link.id)
  }
  await db.run('CREATE UNIQUE INDEX IF NOT EXISTS single_node_file ON files(node)')
  await db.run("INSERT INTO board_migrations (name) VALUES ('single-nodes')")
}
