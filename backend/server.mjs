import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { createSync, SyncError, snapshot } from './sync.mjs'
import { extname, resolve, join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { createAuth, hashPassword } from './auth.mjs'
import { openStorage } from './storage.mjs'
import { preview } from './previews.mjs'

const port = Number(process.env.PORT || 4000)
const host = process.env.HOST || '0.0.0.0'
const localKey = process.env.MOODBOARD_LOCAL_KEY
if (localKey && (host !== '127.0.0.1' || !/^[a-f0-9]{64}$/.test(localKey))) {
  throw new Error('Local access requires a loopback address and a launcher key.')
}
const target = process.env.MOODBOARD_STORAGE || (process.env.SUPABASE_DATABASE_URL || process.env.SUPABASE_URL ? 'supabase' : 'local')
const device = localKey && target === 'supabase' && process.env.MOODBOARD_DEVICE === 'true'
const mode = device ? 'local' : target
const configuredLimit = Number(process.env.MAX_UPLOAD_MB || (mode === 'supabase' ? 50 : 100))
const maxUpload = (mode === 'supabase' ? Math.min(configuredLimit, 50) : configuredLimit) * 1024 * 1024
if (!Number.isSafeInteger(maxUpload) || maxUpload < 1) throw new Error('Invalid MAX_UPLOAD_MB')
const root = resolve(process.env.DATA_DIR || 'data')
const directory = device ? join(root, 'device', new URL(process.env.SUPABASE_URL).hostname) : root
const storage = await openStorage(directory, mode)
const { db, objects } = storage
let remote
function cloud() {
  return remote ??= openStorage(join(root, 'cloud'), 'supabase').catch(error => { remote = undefined; throw error })
}
const passwordQuery = 'SELECT password_hash FROM workspace_auth WHERE id = 1'
const saveHash = 'INSERT INTO workspace_auth (id, password_hash) VALUES (1, ?) ON CONFLICT (id) DO NOTHING'
const sync = device && createSync(storage, async () => {
  const connected = await cloud()
  if (!configuredHash && (await connected.db.one(passwordQuery))?.password_hash !== db.one(passwordQuery)?.password_hash) {
    throw new SyncError('Workspace password changed. Check the cloud account before syncing.')
  }
  return connected
}, directory)
const secure = process.env.COOKIE_SECURE !== 'false'
const configuredHash = process.env.MOODBOARD_PASSWORD_HASH
async function loadAuth() {
  const hash = configuredHash || (await db.one('SELECT password_hash FROM workspace_auth WHERE id = 1'))?.password_hash
  return hash ? createAuth(db, hash, secure) : null
}
if (device && !configuredHash && !db.one(passwordQuery)) {
  const existing = await (await cloud()).db.one(passwordQuery)
  if (existing) db.run(saveHash, existing.password_hash)
}
let auth = await loadAuth()
let setupKey = !auth && localKey ? process.env.MOODBOARD_SETUP_KEY : undefined
let creatingPassword = false
const types = new Set(['todo', 'list', 'gallery', 'video', 'pdf', 'markdown', 'palette', 'code', 'notebook', 'file', 'pairs', 'custom', 'apps', 'text'])
const inlineTypes = new Map(Object.entries({
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp',
  '.gif': 'image/gif', '.avif': 'image/avif', '.bmp': 'image/bmp',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.ogv': 'video/ogg',
  '.pdf': 'application/pdf',
}))
const { run, one, all } = db

class HttpError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

function respond(response, status, data) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  response.end(JSON.stringify(data))
}

async function json(request) {
  if (!request.headers['content-type']?.startsWith('application/json')) {
    throw new HttpError(415, 'Expected JSON.')
  }
  const chunks = []
  let size = 0
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length
    if (size > 8 * 1024 * 1024) {
      request.resume()
      throw new HttpError(413, 'This node contains too much text.')
    }
    chunks.push(chunk)
  }
  let data
  try { data = JSON.parse(Buffer.concat(chunks).toString()) } catch { /* handled below */ }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new HttpError(400, 'Invalid JSON object.')
  return data
}

function field(value, name, max, required = true) {
  if (typeof value !== 'string' || (required && !value.trim()) || value.length > max) {
    throw new HttpError(400, `Invalid ${name}.`)
  }
  return value.trim()
}

function coordinate(value) {
  if (!Number.isFinite(value)) throw new HttpError(400, 'Invalid canvas position.')
  return value
}

// Old palettes and pairs were stored without IDs. Keep their first IDs stable
// across reads until an edit persists them, even for duplicate swatches.
function normalize(value) {
  value.colors?.forEach((color, i) => {
    if (typeof color === 'string') value.colors[i] = { id: 'color-' + i, value: color }
  })
  value.pairs?.forEach((pair, i) => { pair.id ??= 'pair-' + i })
  return value
}

function entries(value) {
  return ['items', 'colors', 'pairs', 'apps'].flatMap(key => (value[key] ?? []).map(row => row.id))
}

function content(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new HttpError(400, 'Invalid node content.')
  const result = {}
  if ('text' in value) {
    if (typeof value.text !== 'string') throw new HttpError(400, 'Invalid node text.')
    result.text = value.text
  }
  if ('fontSize' in value) {
    if (!Number.isInteger(value.fontSize) || value.fontSize < 10 || value.fontSize > 160) throw new HttpError(400, 'Invalid text size.')
    result.fontSize = value.fontSize
  }
  if ('textAlign' in value) {
    if (!['left', 'center', 'right'].includes(value.textAlign)) throw new HttpError(400, 'Invalid text alignment.')
    result.textAlign = value.textAlign
  }
  if ('textColor' in value) {
    if (typeof value.textColor !== 'string' || !/^#[a-f0-9]{6}$/i.test(value.textColor)) throw new HttpError(400, 'Invalid text color.')
    result.textColor = value.textColor
  }
  if ('bold' in value) result.bold = value.bold === true
  if ('language' in value) {
    if (!['javascript', 'python'].includes(value.language)) throw new HttpError(400, 'Invalid language.')
    result.language = value.language
  }
  if ('icon' in value) result.icon = field(value.icon, 'icon', 40)
  if ('apps' in value) {
    if (!Array.isArray(value.apps)) throw new HttpError(400, 'Invalid apps.')
    result.apps = value.apps.map(app => {
      const url = field(app?.url ?? '', 'project URL', 2048, false)
      if (url && (!URL.canParse(url) || !['http:', 'https:'].includes(new URL(url).protocol))) {
        throw new HttpError(400, 'Use an http or https project URL.')
      }
      return { id: app?.id, name: field(app?.name, 'project name', 120), url,
        platform: field(app.platform ?? '', 'platform', 120, false), status: field(app.status, 'status', 40) }
    })
  }
  if ('colors' in value) {
    if (!Array.isArray(value.colors)) throw new HttpError(400, 'Invalid colors.')
    result.colors = value.colors.map((row, i) => {
      const color = typeof row === 'string' ? { id: 'color-' + i, value: row } : row
      if (typeof color?.value !== 'string' || !/^#[0-9a-f]{6}$/i.test(color.value)) throw new HttpError(400, 'Invalid color.')
      return { id: color.id, value: color.value }
    })
  }
  for (const key of ['categories']) {
    if (!(key in value)) continue
    if (!Array.isArray(value[key]) || value[key].some((entry) => typeof entry !== 'string' || entry.length > 120)) {
      throw new HttpError(400, `Invalid ${key}.`)
    }
    result[key] = value[key]
  }
  if ('tags' in value) {
    if (!Array.isArray(value.tags)) throw new HttpError(400, 'Invalid tags.')
    const tags = new Map()
    for (const raw of value.tags) {
      const tag = field(raw, 'tag', 120)
      if (/[#,\s]/u.test(tag)) throw new HttpError(400, 'Separate tags with spaces or commas.')
      tags.set(tag.toLowerCase(), tag)
    }
    result.tags = [...tags.values()]
  }
  if ('pairs' in value) {
    if (!Array.isArray(value.pairs)) throw new HttpError(400, 'Invalid key-value pairs.')
    result.pairs = value.pairs.map((pair, i) => {
      const key = field(pair?.key, 'key', 120)
      if (typeof pair.value !== 'string') throw new HttpError(400, 'Invalid value.')
      return { id: pair.id ?? 'pair-' + i, key, value: pair.value }
    })
  }
  if ('items' in value) {
    if (!Array.isArray(value.items) || value.items.some((item) => !item || typeof item.id !== 'string'
      || typeof item.text !== 'string' || typeof item.done !== 'boolean' || typeof item.category !== 'string')) {
      throw new HttpError(400, 'Invalid list items.')
    }
    result.items = value.items.map(({ id, text, done, category }) => ({ id, text, done, category }))
  }
  const ids = entries(result)
  if (ids.length > 1 && ids.length !== result.items?.length) throw new HttpError(400, 'Create a separate node for each item.')
  if (ids.some(id => typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,120}$/.test(id) || id === 'node')
    || new Set(ids).size !== ids.length) throw new HttpError(400, 'Invalid or duplicate entry ID.')
  return JSON.stringify(result)
}

function requireRow(row) {
  if (!row) throw new HttpError(404, 'This item no longer exists.')
  return row
}

const cleaningFiles = new Set()
async function cleanFiles(store = storage) {
  if (cleaningFiles.has(store)) return
  cleaningFiles.add(store)
  const { db: { all, one, run }, objects } = store
  try {
    for (const { id } of await all('SELECT id FROM file_deletions LIMIT 100')) {
      try {
        if (!await one('SELECT 1 FROM files WHERE id = ?', id)) await objects.remove(id)
        await run('DELETE FROM file_deletions WHERE id = ?', id)
      } catch (error) {
        console.error('Attachment cleanup will retry:', error.message)
      }
    }
  } catch (error) {
    console.error('Could not check pending attachment cleanup:', error.code ?? error.name)
  } finally {
    cleaningFiles.delete(store)
  }
}

async function board(space) {
  if (mode === 'supabase') {
    // Read all three collections in one snapshot without multiplying rows across joins.
    const result = requireRow(await one(`SELECT
      (SELECT json_agg(json_build_object('id', n.id, 'space', n.space, 'type', n.type,
        'title', n.title, 'x', n.x, 'y', n.y, 'width', n.width, 'height', n.height, 'content', n.content::json) ORDER BY n.ordering)
        FROM nodes n WHERE n.space = s.id) AS nodes,
      (SELECT json_agg(json_build_object('id', f.id, 'node', f.node, 'name', f.name,
        'type', f.type, 'size', f.size) ORDER BY f.ordering)
        FROM files f JOIN nodes n ON n.id = f.node WHERE n.space = s.id) AS files,
      (SELECT json_agg(json_build_object('id', e.id, 'source', e.source, 'target', e.target)
        ORDER BY e.ordering) FROM edges e WHERE e.space = s.id) AS edges,
      (SELECT json_agg(json_build_object('id', e.id, 'source', e.source, 'target', e.target,
        'sourceHandle', e.source_handle, 'targetHandle', e.target_handle) ORDER BY e.ordering)
        FROM entry_edges e WHERE e.space = s.id) AS links
      FROM spaces s WHERE s.id = ?`, space))
    const nodes = result.nodes ?? []
    const byId = new Map(nodes.map((node) => [node.id, node.files = []]))
    for (const file of result.files ?? []) byId.get(file.node).push(file)
    for (const node of nodes) normalize(node.content)
    return { nodes, edges: [...(result.edges ?? []), ...(result.links ?? [])] }
  }
  requireRow(await one('SELECT 1 FROM spaces WHERE id = ?', space))
  const attachments = new Map()
  for (const file of await all('SELECT f.id, f.node, f.name, f.type, f.size FROM files f JOIN nodes n ON n.id = f.node WHERE n.space = ? ORDER BY f.rowid', space)) {
    if (!attachments.has(file.node)) attachments.set(file.node, [])
    attachments.get(file.node).push(file)
  }
  return {
    nodes: (await all('SELECT id, space, type, title, x, y, width, height, content FROM nodes WHERE space = ? ORDER BY rowid', space)).map((node) => ({
      ...node, content: normalize(JSON.parse(node.content)), files: attachments.get(node.id) ?? [],
    })),
    edges: [
      ...await all('SELECT id, source, target FROM edges WHERE space = ? ORDER BY rowid', space),
      ...await all('SELECT id, source, target, source_handle AS sourceHandle, target_handle AS targetHandle FROM entry_edges WHERE space = ? ORDER BY rowid', space),
    ],
  }
}

async function upload(request, node, kind) {
  let name
  try { name = decodeURIComponent(request.headers['x-file-name'] || '') } catch { name = '' }
  name = field(name.replace(/[\\/\p{Cc}]/gu, '_'), 'file name', 255)
  const length = Number(request.headers['content-length'])
  if (!Number.isSafeInteger(length) || length < 0) throw new HttpError(411, 'A file size is required.')
  if (length > maxUpload) {
    request.resume()
    throw new HttpError(413, `Files can be up to ${maxUpload / 1024 / 1024} MB.`)
  }
  const id = randomUUID()
  const type = inlineTypes.get(extname(name).toLowerCase()) || 'application/octet-stream'
  const expected = { gallery: 'image/', video: 'video/', pdf: 'application/pdf' }[kind]
  if (kind !== 'file' && (!expected || !type.startsWith(expected))) throw new HttpError(400, 'Choose a matching file for this node.')
  try {
    await objects.put(id, request, length, type)
    await run('INSERT INTO files (id, node, name, type, size) VALUES (?, ?, ?, ?, ?)', id, node, name, type, length)
    return { id, node, name, type, size: length }
  } catch (error) {
    try {
      await run('INSERT INTO file_deletions VALUES (?) ON CONFLICT DO NOTHING', id)
      void cleanFiles()
    } catch {
      // A database outage can prevent queuing cleanup after an interrupted upload.
      await objects.remove(id).catch(() => console.error('Could not clean up an interrupted upload.'))
    }
    throw error
  }
}

async function serveFile(request, response, file, download) {
  const attachment = download || file.type === 'application/octet-stream'
  const encoded = encodeURIComponent(file.name).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16))
  response.setHeader('Content-Type', attachment ? 'application/octet-stream' : file.type)
  response.setHeader('Content-Disposition', `${attachment ? 'attachment' : 'inline'}; filename*=UTF-8''${encoded}`)
  response.setHeader('Content-Security-Policy', 'default-src \'none\'; sandbox')
  response.setHeader('Accept-Ranges', 'bytes')
  let start = 0
  let end = file.size - 1
  if (request.headers.range) {
    const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.range)
    if (range?.[1]) {
      start = Number(range[1])
      if (range[2]) end = Math.min(end, Number(range[2]))
    } else if (range?.[2]) {
      start = Math.max(0, file.size - Number(range[2]))
    }
    if (!range || (!range[1] && !range[2]) || start > end) {
      response.writeHead(416, { 'Content-Range': `bytes */${file.size}` }).end()
      return
    }
    response.setHeader('Content-Range', `bytes ${start}-${end}/${file.size}`)
  }
  const body = request.method === 'HEAD' || !file.size ? null : await objects.read(file.id, start, end, file.size)
  response.writeHead(request.headers.range ? 206 : 200, { 'Content-Length': end - start + 1 })
  if (body) await pipeline(body, response)
  else response.end()
}

const server = createServer(async (request, response) => {
  response.setHeader('Cache-Control', 'no-store')
  response.setHeader('X-Content-Type-Options', 'nosniff')
  response.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
  try {
    const url = new URL(request.url, 'http://localhost')
    const [api, resource, id, child, childId] = url.pathname.split('/').filter(Boolean)
    const method = request.method
    if (api !== 'api') throw new HttpError(404, 'Unknown route.')
    if (resource === 'health' && method === 'GET') return respond(response, 200, { ok: true })
    if (localKey && (request.headers.host !== `127.0.0.1:${port}` || request.headers['x-moodboard-local-key'] !== localKey)) {
      throw new HttpError(403, 'Open Moodboard from the local frontend.')
    }
    if (method !== 'GET' && method !== 'HEAD'
      && (request.headers['x-moodboard-request'] !== '1' || request.headers['sec-fetch-site'] === 'cross-site')) {
      throw new HttpError(403, 'Request must come from Moodboard.')
    }
    if (resource === 'session') {
      if (!auth) auth = await loadAuth()
      if (!auth && method === 'GET') return respond(response, 200, { authenticated: false, needsSetup: true })
      if (method === 'GET') return respond(response, 200, { authenticated: await auth.authenticated(request) })
      if (method === 'POST') {
        const { password, setupToken } = await json(request)
        if (!auth) {
          if (!setupKey || setupToken !== setupKey) throw new HttpError(403, 'Open the setup page from start.bat on your computer.')
          if (typeof password !== 'string' || password.trim().length < 12 || password.length > 256) {
            throw new HttpError(400, 'Use 12 to 256 characters for your workspace password.')
          }
          if (creatingPassword) throw new HttpError(409, 'Password setup in progress.')
          creatingPassword = true
          try {
            const hash = await hashPassword(password)
            const inserted = await (device ? (await cloud()).db : db).run(saveHash, hash)
            if (device) db.run(saveHash, (await (await cloud()).db.one(passwordQuery)).password_hash)
            auth = await loadAuth()
            setupKey = undefined
            if (!inserted) throw new HttpError(409, 'Password already set. Refresh to sign in.')
          } finally { creatingPassword = false }
        }
        const login = await auth.login(password)
        if (login.status === 429) throw new HttpError(429, 'Too many attempts. Try again in a minute.')
        if (!login.cookie) throw new HttpError(401, 'Incorrect password.')
        response.setHeader('Set-Cookie', login.cookie)
        return respond(response, 200, { authenticated: true })
      }
      if (method === 'DELETE') {
        if (auth) response.setHeader('Set-Cookie', await auth.logout(request))
        return respond(response, 200, { authenticated: false })
      }
    }
    if (!auth || !await auth.authenticated(request)) throw new HttpError(401, 'Sign in to continue.')
    if (resource === 'sync') {
      if (!sync) {
        if (method === 'GET' && !id) return respond(response, 200, { enabled: false })
        throw new HttpError(404, 'Sync requires the Windows launcher.')
      }
      if (method === 'GET' && id && child === 'export') {
        const board = snapshot(db, id)
        requireRow(board.space)
        response.setHeader('Content-Disposition', 'attachment; filename="moodboard.json"')
        return respond(response, 200, board)
      }
      try {
        if (method === 'GET' && !id) return respond(response, 200, { enabled: true, ...await sync.list(url.searchParams.get('cloud') === '1') })
        if (method === 'POST' && id) {
          const result = await sync.run(id, await json(request))
          if (result.ok) {
            void cleanFiles()
            void cleanFiles(await cloud())
          }
          return respond(response, 200, result)
        }
      } catch (error) {
        if (error instanceof SyncError || error instanceof HttpError) throw new HttpError(error.status, error.message)
        console.error('Sync failed', error.code ?? error.name)
        throw new HttpError(503, 'Sync failed. Check the connection, Supabase and media access, then retry. Local edits are saved.')
      }
      throw new HttpError(404, 'Unknown sync operation.')
    }
    if (resource === 'spaces' && !id) {
      if (method === 'GET') return respond(response, 200, await all('SELECT id, name, description FROM spaces ORDER BY rowid'))
      if (method === 'POST') {
        const data = await json(request)
        const space = { id: randomUUID(), name: field(data.name, 'space name', 120), description: field(data.description ?? '', 'description', 3000, false) }
        await run('INSERT INTO spaces (id, name, description) VALUES (?, ?, ?)', space.id, space.name, space.description)
        return respond(response, 201, space)
      }
    }
    if (resource === 'spaces' && id) {
      if (child === 'positions' && method === 'PATCH') {
        const { positions } = await json(request)
        if (!Array.isArray(positions) || !positions.length) throw new HttpError(400, 'Missing positions.')
        const moves = positions.map((p) => ({
          id: field(p?.id, 'node ID', 64), x: coordinate(p.x), y: coordinate(p.y),
        }))
        positions.forEach(({ width, height }, index) => {
          if (width == null && height == null) return
          if (![width, height].every(n => Number.isFinite(n) && n >= 1 && n <= 16384)) throw new HttpError(400, 'Invalid node size.')
          Object.assign(moves[index], { width, height })
        })
        const rows = mode === 'supabase'
          ? 'json_to_recordset(?::json) AS p(id text, x double precision, y double precision, width double precision, height double precision)'
          : `(SELECT json_extract(value, '$.id') AS id, json_extract(value, '$.x') AS x,
              json_extract(value, '$.y') AS y, json_extract(value, '$.width') AS width,
              json_extract(value, '$.height') AS height FROM json_each(?)) AS p`
        const changed = await run(`UPDATE nodes AS n SET x = p.x, y = p.y,
          width = COALESCE(p.width, n.width), height = COALESCE(p.height, n.height)
          FROM ${rows} WHERE n.space = ? AND n.id = p.id`, JSON.stringify(moves), id)
        return respond(response, 200, { changed })
      }
      if (!child && method === 'PATCH') {
        const data = await json(request)
        const name = field(data.name, 'space name', 120)
        const description = field(data.description ?? '', 'description', 3000, false)
        requireRow(await run('UPDATE spaces SET name = ?, description = ? WHERE id = ?', name, description, id))
        return respond(response, 200, { id, name, description })
      }
      if (!child && method === 'DELETE') {
        requireRow(await run('DELETE FROM spaces WHERE id = ?', id))
        void cleanFiles()
        return respond(response, 200, { ok: true })
      }
      if (child === 'board' && method === 'GET') return respond(response, 200, await board(id))
      if (child === 'nodes' && method === 'POST') {
        const data = await json(request)
        if (!types.has(data.type)) throw new HttpError(400, 'Unknown node type.')
        const node = { id: randomUUID(), space: id, type: data.type, title: field(data.title, 'node title', 120), x: coordinate(data.x), y: coordinate(data.y) }
        const initial = node.type === 'palette' ? { colors: [{ id: randomUUID(), value: '#a1a1aa' }] } : {}
        await run('INSERT INTO nodes (id, space, type, title, x, y, content) VALUES (?, ?, ?, ?, ?, ?, ?)', node.id, id, node.type, node.title, node.x, node.y, JSON.stringify(initial))
        return respond(response, 201, { ...node, content: initial, files: [] })
      }
      if (child === 'edges' && method === 'POST') {
        const { source, target, sourceHandle = 'node', targetHandle = 'node' } = await json(request)
        if (typeof source !== 'string' || typeof target !== 'string' || source === target) {
          throw new HttpError(400, 'Choose two different nodes from this space.')
        }
        if (sourceHandle !== 'node' || targetHandle !== 'node') {
          const endpoints = await all('SELECT id, type, content FROM nodes WHERE space = ? AND id IN (?, ?)', id, source, target)
          for (const [nodeId, handle] of [[source, sourceHandle], [target, targetHandle]]) {
            const node = endpoints.find(row => row.id === nodeId)
            if (!node || (handle !== 'node' && (node.type !== 'todo' ||
              !JSON.parse(node.content).items?.some(item => item.id === handle)))) {
              throw new HttpError(400, 'Choose a node or an existing task in this space.')
            }
          }
          const link = await one(`INSERT INTO entry_edges (id, space, source, target, source_handle, target_handle)
            VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (space, source, target, source_handle, target_handle)
            DO UPDATE SET target_handle = excluded.target_handle
            RETURNING id, source, target, source_handle AS "sourceHandle", target_handle AS "targetHandle"`,
            'task-' + randomUUID(), id, source, target, sourceHandle, targetHandle)
          return respond(response, 201, link)
        }
        const edge = await one(`INSERT INTO edges (id, space, source, target)
          SELECT ?, ?, ?, ? WHERE (SELECT count(*) FROM nodes WHERE space = ? AND id IN (?, ?)) = 2
          ON CONFLICT (space, source, target) DO UPDATE SET target = excluded.target
          RETURNING id, source, target`, randomUUID(), id, source, target, id, source, target)
        if (!edge) throw new HttpError(400, 'Choose two different nodes from this space.')
        return respond(response, 201, edge)
      }
      if (child === 'edges' && childId && method === 'DELETE') {
        const table = childId.startsWith('task-') ? 'entry_edges' : 'edges'
        await run(`DELETE FROM ${table} WHERE id = ? AND space = ?`, childId, id)
        return respond(response, 200, { ok: true })
      }
    }
    if (resource === 'nodes' && id) {
      if (child === 'files' && method === 'POST') {
        const owner = requireRow(await one('SELECT type, (SELECT count(*) FROM files WHERE node = nodes.id) AS total FROM nodes WHERE id = ?', id))
        if (Number(owner.total)) throw new HttpError(409, 'This node already has a file.')
        return respond(response, 201, await upload(request, id, owner.type))
      }
      if (!child && method === 'PATCH') {
        const data = await json(request)
        const title = 'title' in data ? field(data.title, 'node title', 120) : null
        const x = 'x' in data ? coordinate(data.x) : null
        const y = 'y' in data ? coordinate(data.y) : null
        const details = 'content' in data ? content(data.content) : null
        const next = data.content
        const allowed = next?.colors?.length ? ['palette'] : next?.apps?.length ? ['apps']
          : next?.pairs?.length ? ['pairs'] : next?.items?.length > 1 ? ['todo'] : next?.items?.length ? ['todo', 'list']
            : next?.text ? ['markdown', 'code', 'notebook', 'text'] : []
        const guard = allowed.length ? ' AND type IN (' + allowed.map(() => '?').join(', ') + ')' : ''
        const node = requireRow(await one(`UPDATE nodes SET title = COALESCE(?, title), x = COALESCE(?, x),
          y = COALESCE(?, y), content = COALESCE(?, content) WHERE id = ?${guard} RETURNING id, title, type, x, y, content`, title, x, y, details, id, ...allowed))
        const saved = normalize(JSON.parse(node.content))
        if (details && node.type === 'todo') {
          const keep = JSON.stringify(['node', ...(saved.items ?? []).map(item => item.id)])
          const ids = mode === 'local' ? 'SELECT value FROM json_each(?)' : 'SELECT json_array_elements_text(?::json)'
          await run(`DELETE FROM entry_edges WHERE (source = ? AND source_handle NOT IN (${ids}))
            OR (target = ? AND target_handle NOT IN (${ids}))`, id, keep, id, keep)
        }
        return respond(response, 200, { ...node, content: saved })
      }
      if (!child && method === 'DELETE') {
        requireRow(await run('DELETE FROM nodes WHERE id = ?', id))
        void cleanFiles()
        return respond(response, 200, { ok: true })
      }
    }
    if (resource === 'files' && id) {
      const file = requireRow(await one('SELECT id, node, name, type, size FROM files WHERE id = ?', id))
      if ((method === 'GET' || method === 'HEAD') && url.searchParams.has('preview') && !url.searchParams.has('download')) {
        if (!file.type.startsWith('image/') || !file.size) throw new HttpError(400, 'Expected an image.')
        const data = await preview(objects, file)
        response.writeHead(200, { 'Content-Type': 'image/webp', 'Content-Length': data.length })
        return response.end(method === 'HEAD' ? undefined : data)
      }
      if (method === 'GET' || method === 'HEAD') return await serveFile(request, response, file, url.searchParams.has('download'))
      if (method === 'DELETE') {
        await run('DELETE FROM files WHERE id = ?', id)
        void cleanFiles()
        return respond(response, 200, { ok: true })
      }
    }
    throw new HttpError(404, 'Unknown route.')
  } catch (error) {
    if (response.headersSent || response.destroyed) return
    if (error.code === '23505' || error.errcode === 2067) return respond(response, 409, { error: 'This item already exists.' })
    if (error.code === '23503' || error.errcode === 787) return respond(response, 404, { error: 'This item no longer exists.' })
    if (!(error instanceof HttpError)) console.error(error.code ?? error.name)
    for (const header of ['Content-Range', 'Content-Disposition', 'Content-Length']) response.removeHeader(header)
    return respond(response, error instanceof HttpError ? error.status : 500, { error: error instanceof HttpError ? error.message : 'The server could not complete this request.' })
  }
})

server.listen(port, host, () => {
  console.log(`Moodboard API listening on ${port} (${mode} storage)`)
  void cleanFiles()
})
setInterval(() => void cleanFiles(), 30_000).unref()
