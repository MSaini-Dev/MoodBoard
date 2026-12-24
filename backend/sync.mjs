import { createHash, randomUUID } from 'node:crypto'
import { isDeepStrictEqual as same } from 'node:util'
import { join } from 'node:path'
import { copyFile, stat, unlink, rename } from 'node:fs/promises'
import { createWriteStream } from 'node:fs'
import { pipeline } from 'node:stream/promises'
import { configured, uploadDrive } from './drive.mjs'

export class SyncError extends Error {
  constructor(message, status = 409) { super(message); this.status = status }
}

const empty = () => ({ space: null, nodes: {}, edges: {} })
const defaults = { mode: 'local', media: 'drive', excluded: ['pairs'] }
const keys = (...sets) => new Set(sets.flatMap(set => Object.keys(set ?? {})))
const version = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const readSpace = 'SELECT id,name,description FROM spaces WHERE id = ?'
const readNodes = `SELECT n.id,n.type,n.title,n.x,n.y,n.width,n.height,n.content,
  f.id AS attachment,f.name,f.type AS mime,f.size,f.drive_id FROM nodes n LEFT JOIN files f ON n.id=f.node
  WHERE n.space=? ORDER BY n.rowid`
const readEdges = `SELECT id,source,target,'node' AS src,'node' AS dst FROM edges WHERE space=?
  UNION ALL SELECT id,source,target,source_handle AS src,target_handle AS dst FROM entry_edges WHERE space=? ORDER BY id`

function assemble(space, rows, edges) {
  const result = empty()
  if (!space) return result
  result.space = { ...space }
  for (const { attachment, name, mime, size, drive_id, ...node } of rows) {
    node.content = JSON.parse(node.content)
    if (result.nodes[node.id]) throw new SyncError('Split multiple attachments into separate nodes before syncing.')
    if (attachment) node.file = { id: attachment, name, type: mime, size, drive_id }
    result.nodes[node.id] = node
  }
  for (const edge of edges) result.edges[edge.id] = { ...edge }
  return result
}

export function snapshot(db, id) {
  return assemble(db.one(readSpace, id), db.all(readNodes, id), db.all(readEdges, id, id))
}

async function remoteSnapshot(db, id) {
  return assemble(await db.one(readSpace, id), await db.all(readNodes, id), await db.all(readEdges, id, id))
}

// Merge independent edits, including different tasks in one To-do. Never guess
// which version of the same changed field a user wants to keep.
function mergeValue(base, local, cloud, path, conflicts, choice) {
  if (same(local, cloud) || same(base, cloud)) return local
  if (same(base, local)) return cloud
  const objects = [base, local, cloud]
  if (objects.every(v => v && typeof v === 'object' && !Array.isArray(v))) {
    const merged = Object.create(null)
    for (const key of keys(local, cloud, base)) {
      const value = mergeValue(base[key], local[key], cloud[key], path + '.' + key, conflicts, choice)
      if (value !== undefined) merged[key] = value
    }
    return merged
  }
  if (path.endsWith('.items') && [local, cloud].every(Array.isArray)) {
    const records = arr => Object.fromEntries((arr ?? []).map(item => [item.id, item]))
    return Object.values(mergeValue(records(base), records(local), records(cloud), path + '.tasks', conflicts, choice))
  }
  conflicts.push(path)
  return choice === 'cloud' ? cloud : local
}

export function plan(base, local, cloud, excluded, choice) {
  const ignored = new Set()
  for (const board of [base, local, cloud]) {
    for (const node of Object.values(board.nodes)) if (excluded.includes(node.type)) ignored.add(node.id)
  }
  const included = edge => !ignored.has(edge.source) && !ignored.has(edge.target)
  const subset = (board, keep) => ({
    space: board.space,
    nodes: Object.fromEntries(Object.entries(board.nodes).filter(([id]) => !ignored.has(id) === keep)),
    edges: Object.fromEntries(Object.entries(board.edges).filter(([, edge]) => included(edge) === keep)),
  })
  const conflicts = []
  const merged = structuredClone(mergeValue(subset(base, true), subset(local, true), subset(cloud, true), 'space', conflicts, choice))
  function complete(board) {
    const rest = subset(board, false)
    const nodes = { ...rest.nodes, ...merged.nodes }
    const edges = { ...rest.edges, ...merged.edges }
    const unique = new Set()
    for (const [key, edge] of Object.entries(edges)) {
      const valid = (id, handle) => nodes[id] && (handle === 'node' || ['items','colors','pairs','apps'].some(k => nodes[id].content[k]?.some(item => item.id === handle)))
      const pair = JSON.stringify([edge.source, edge.target, edge.src, edge.dst])
      if (!valid(edge.source, edge.src) || !valid(edge.target, edge.dst) || unique.has(pair)) delete edges[key]
      else unique.add(pair)
    }
    return { space: merged.space, nodes, edges }
  }
  return { local: complete(local), cloud: complete(cloud), base: complete(base), conflicts }
}

function statements(before, after) {
  const changes = []
  const { id, name, description } = after.space
  if (!same(before.space, after.space)) changes.push([
    'INSERT INTO spaces(id,name,description) VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,description=excluded.description',
    id, name, description])
  for (const edge of Object.values(before.edges)) {
    if (!same(after.edges[edge.id], edge)) changes.push([
      'DELETE FROM ' + (edge.src === 'node' && edge.dst === 'node' ? 'edges' : 'entry_edges') + ' WHERE space=? AND id=?', id, edge.id])
  }
  for (const node of Object.values(before.nodes)) {
    const next = after.nodes[node.id]
    if (!next) changes.push(['DELETE FROM nodes WHERE space=? AND id=?', id, node.id])
    else if (node.file && node.file.id !== next.file?.id) changes.push(['DELETE FROM files WHERE id=? AND node=?', node.file.id, node.id])
  }
  for (const node of Object.values(after.nodes)) {
    const old = before.nodes[node.id]
    if (same(old, node)) continue
    const values = [node.type, node.title, node.x, node.y, node.width, node.height, JSON.stringify(node.content), id, node.id]
    changes.push([old ? 'UPDATE nodes SET type=?,title=?,x=?,y=?,width=?,height=?,content=? WHERE space=? AND id=?'
      : 'INSERT INTO nodes(type,title,x,y,width,height,content,space,id) VALUES (?,?,?,?,?,?,?,?,?)', ...values])
    const f = node.file
    if (f && old?.file?.id !== f.id) changes.push(['INSERT INTO files(id,node,name,type,size,drive_id) VALUES (?,?,?,?,?,?)',
      f.id, node.id, f.name, f.type, f.size, f.drive_id])
    else if (f && old.file.drive_id !== f.drive_id) changes.push(['UPDATE files SET drive_id=? WHERE id=?', f.drive_id, f.id])
  }
  for (const edge of Object.values(after.edges)) {
    if (same(edge, before.edges[edge.id])) continue
    const values = [edge.id, id, edge.source, edge.target]
    changes.push(edge.src === 'node' && edge.dst === 'node'
      ? ['INSERT INTO edges(id,space,source,target) VALUES (?,?,?,?)', ...values]
      : ['INSERT INTO entry_edges(id,space,source,target,source_handle,target_handle) VALUES (?,?,?,?,?,?)', ...values, edge.src, edge.dst])
  }
  return changes
}

function changes(base, local, excluded) {
  const list = []
  if (!same(base.space, local.space)) list.push(base.space ? 'Space details' : 'New space')
  for (const key of keys(local.nodes, base.nodes)) {
    const a = base.nodes[key], b = local.nodes[key]
    if (!same(a, b) && !excluded.includes((b ?? a).type)) {
      list.push((!a ? 'Added ' : !b ? 'Removed ' : 'Updated ') + (b ?? a).title)
    }
  }
  for (const key of keys(local.edges, base.edges)) {
    const edge = local.edges[key] ?? base.edges[key]
    if ([edge.source, edge.target].some(id => excluded.includes((local.nodes[id] ?? base.nodes[id])?.type))) continue
    if (!same(local.edges[key], base.edges[key])) list.push(local.edges[key] ? 'New connection' : 'Removed connection')
  }
  return list
}

export function createSync(local, getCloud, directory) {
  const { db } = local
  const busy = new Set()
  const state = id => {
    const row = db.one('SELECT * FROM space_sync WHERE space=?', id)
    return { policy: row ? JSON.parse(row.policy) : defaults, base: row?.base ? JSON.parse(row.base) : empty(), synced: row?.synced }
  }
  function record(id, policy, base, synced) {
    db.run('INSERT INTO space_sync(space,policy,base,synced) VALUES (?,?,?,?) ON CONFLICT(space) DO UPDATE SET policy=excluded.policy,base=excluded.base,synced=excluded.synced',
      id, JSON.stringify(policy), JSON.stringify(base), synced ?? null)
  }
  function status(id) {
    const { policy, base, synced } = state(id)
    return { id, ...policy, synced, linked: !!base.space, busy: busy.has(id),
      pending: policy.mode === 'local' ? [] : changes(base, snapshot(db, id), policy.excluded) }
  }
  const path = id => {
    if (!/^[a-z0-9-]{1,80}$/i.test(id)) throw new SyncError('Invalid file identifier.')
    return join(directory, 'files', id)
  }
  async function download(remote, file) {
    const destination = path(file.id)
    if ((await stat(destination).catch(() => null))?.size === file.size) return
    const temp = destination + '.' + randomUUID()
    try {
      const source = file.size ? await remote.objects.read(file.id, 0, file.size - 1, file.size) : []
      await pipeline(source, createWriteStream(temp, { flags: 'wx' }))
      if ((await stat(temp)).size !== file.size) throw new SyncError('Incomplete download. Please retry.')
      await rename(temp, destination)
    } finally { await unlink(temp).catch(() => {}) }
  }
  async function duplicate(board) {
    const copy = empty()
    copy.space = { ...board.space, id: randomUUID(), name: board.space.name.slice(0, 105) + ' (local copy)' }
    const ids = new Map()
    for (const node of Object.values(board.nodes)) {
      const row = structuredClone(node)
      ids.set(node.id, row.id = randomUUID())
      if (row.file) {
        row.file.id = randomUUID()
        row.file.drive_id = null
        await copyFile(path(node.file.id), path(row.file.id))
      }
      copy.nodes[row.id] = row
    }
    for (const edge of Object.values(board.edges)) {
      const id = (edge.src === 'node' && edge.dst === 'node' ? '' : 'task-') + randomUUID()
      copy.edges[id] = { ...edge, id, source: ids.get(edge.source), target: ids.get(edge.target) }
    }
    local.atomic(() => { for (const stmt of statements(empty(), copy)) db.run(...stmt) })
  }
  async function run(id, body) {
    if (busy.has(id)) throw new SyncError('This space is syncing. Try again shortly.')
    const current = snapshot(db, id)
    const { policy, base, synced } = state(id)
    if (body.action === 'settings') {
      if (!current.space || !['local','manual','auto'].includes(body.mode) || !['drive','supabase'].includes(body.media)
        || !Array.isArray(body.excluded) || body.excluded.some(x => typeof x !== 'string')) throw new SyncError('Invalid sync settings.', 400)
      record(id, { mode: body.mode, media: body.media, excluded: body.excluded }, base, synced)
      return status(id)
    }
    const restore = body.action === 'restore'
    if (restore && current.space) throw new SyncError('Already on this device.')
    if (!restore && !current.space) throw new SyncError('Space not found.', 404)
    if (!restore && policy.mode === 'local' && body.action !== 'unlink') throw new SyncError('Enable manual sync for this space first.')
    busy.add(id)
    try {
      const remote = await getCloud()
      const cloud = await remote.transaction(tx => remoteSnapshot(tx, id))
      const revision = version([cloud, current])
      if (body.action === 'unlink') {
        if (!base.space || !same(base, cloud) || body.confirm !== current.space.name) throw new SyncError('Cloud copy changed or name mismatch. Sync and review first.')
        await remote.transaction(async tx => {
          if (!same(cloud, await remoteSnapshot(tx, id))) throw new SyncError('Cloud changed. Review first.')
          await tx.run('DELETE FROM spaces WHERE id=?', id)
        })
        record(id, { ...policy, mode: 'local' }, empty())
        return { ok: true }
      }
      if (!['sync','restore'].includes(body.action)) throw new SyncError('Unknown action.', 400)
      if (body.choice && body.revision !== revision) throw new SyncError('Data changed while reviewing. Sync again.')
      if (!cloud.space && (restore || base.space)) throw new SyncError('Cloud copy missing. Local data has been retained.')
      const chosen = restore ? { ...defaults, mode: 'manual', excluded: [] } : policy
      const result = plan(base, current, cloud, chosen.excluded, body.choice === 'both' ? 'cloud' : body.choice)
      if (result.conflicts.length && !['local','cloud','both'].includes(body.choice)) {
        return { revision, conflicts: result.conflicts.map(field => field.replace(/space\.nodes\.([^.]+)/, (_, key) =>
          current.nodes[key]?.title ?? cloud.nodes[key]?.title ?? 'Node')) }
      }
      if (result.conflicts.length && body.choice === 'both') await duplicate(current)
      for (const node of Object.values(result.cloud.nodes)) {
        const f = node.file
        if (!f || cloud.nodes[node.id]?.file?.id === f.id) continue
        const source = () => local.objects.read(f.id, 0, Math.max(0, f.size - 1), f.size)
        if (chosen.media === 'drive') {
          if (!configured()) throw new SyncError('Run connect-drive.bat first, or choose Supabase Storage in settings.')
          try { f.drive_id = await uploadDrive(f, source) }
          catch { throw new SyncError('Drive upload failed. Check access and retry. Your local files are safe.') }
        } else {
          if (f.size > 50 * 1024 * 1024) throw new SyncError('File exceeds the Supabase upload limit. Choose Drive.')
          await remote.objects.put(f.id, await source(), f.size, f.type, true)
          f.drive_id = null
        }
      }
      for (const node of Object.values(result.local.nodes)) {
        if (node.file && current.nodes[node.id]?.file?.id !== node.file.id) await download(remote, node.file)
      }
      if (!same(current, snapshot(db,id))) throw new SyncError('This space changed during sync. Retry when edits are complete.')
      const writes = restore ? [] : statements(cloud, result.cloud)
      if (writes.length) await remote.transaction(async tx => {
        if (!same(cloud, await remoteSnapshot(tx, id))) throw new SyncError('The cloud changed. Sync again to compare.')
        for (const stmt of writes) await tx.run(...stmt)
      })
      local.atomic(() => {
        if (!same(current, snapshot(db, id))) throw new SyncError('Local changes retained. Sync again.')
        for (const stmt of statements(current, result.local)) db.run(...stmt)
        record(id, chosen, result.base, new Date().toISOString())
      })
      return { ok: true, changed: !same(current, result.local) }
    } finally { busy.delete(id) }
  }
  return { run, busy, status, async list(cloud) {
    const spaces = db.all('SELECT id FROM spaces ORDER BY rowid').map(row => status(row.id))
    const available = cloud ? await (await getCloud()).db.all('SELECT id,name FROM spaces ORDER BY rowid') : []
    return { spaces, drive: configured(), available: available.filter(s => !spaces.some(l => l.id === s.id)) }
  } }
}
