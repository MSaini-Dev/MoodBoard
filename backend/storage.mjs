import { createReadStream, createWriteStream, existsSync, mkdirSync } from 'node:fs'
import { readFile, stat, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { DatabaseSync } from 'node:sqlite'
import pg from 'pg'
import { readDrive } from './drive.mjs'
import { splitCollections } from './single-nodes.mjs'

const entrySchema = (ordering) => `
  CREATE TABLE IF NOT EXISTS entry_edges (
    id TEXT PRIMARY KEY, space TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
    source TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
    target TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
    source_handle TEXT NOT NULL, target_handle TEXT NOT NULL,
    ${ordering}
    UNIQUE(space, source, target, source_handle, target_handle)
  );
  CREATE INDEX IF NOT EXISTS entry_source ON entry_edges(source);
  CREATE INDEX IF NOT EXISTS entry_target ON entry_edges(target);
`

async function openLocal(directory) {
  const files = join(directory, 'files')
  mkdirSync(files, { recursive: true })
  const db = new DatabaseSync(join(directory, 'moodboard.sqlite'))
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS spaces (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS nodes (
      id TEXT PRIMARY KEY, space TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
      type TEXT NOT NULL, title TEXT NOT NULL, x REAL NOT NULL, y REAL NOT NULL,
      content TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS edges (
      id TEXT PRIMARY KEY, space TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
      source TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
      target TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
      UNIQUE(space, source, target)
    );
    ${entrySchema('')}
    CREATE TABLE IF NOT EXISTS files (
      id TEXT PRIMARY KEY, node TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
      name TEXT NOT NULL, type TEXT NOT NULL, size INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS space_sync (
      space TEXT PRIMARY KEY REFERENCES spaces(id) ON DELETE CASCADE,
      policy TEXT NOT NULL, base TEXT, synced TEXT
    );
    CREATE TABLE IF NOT EXISTS workspace_auth (
      id INTEGER PRIMARY KEY CHECK (id = 1), password_hash TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY, credential TEXT NOT NULL, expires INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS file_deletions (id TEXT PRIMARY KEY);
    CREATE TRIGGER IF NOT EXISTS queue_file_delete AFTER DELETE ON files
      BEGIN INSERT OR IGNORE INTO file_deletions VALUES (old.id); END;
    CREATE INDEX IF NOT EXISTS nodes_space ON nodes(space);
    CREATE INDEX IF NOT EXISTS files_node ON files(node);
    CREATE INDEX IF NOT EXISTS edges_source ON edges(source);
    CREATE INDEX IF NOT EXISTS edges_target ON edges(target);
  `)
  const dbApi = {
    run: (sql, ...params) => db.prepare(sql).run(...params).changes,
    one: (sql, ...params) => db.prepare(sql).get(...params),
    all: (sql, ...params) => db.prepare(sql).all(...params),
  }
  db.exec('BEGIN IMMEDIATE')
  try {
    const columns = db.prepare('PRAGMA table_info(nodes)').all()
    for (const name of ['width', 'height']) {
      if (!columns.some(c => c.name === name)) db.exec(`ALTER TABLE nodes ADD COLUMN ${name} REAL`)
    }
    if (!db.prepare('PRAGMA table_info(files)').all().some(c => c.name === 'drive_id')) db.exec('ALTER TABLE files ADD COLUMN drive_id TEXT')
    await splitCollections(dbApi)
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    db.close()
    throw error
  }
  const objects = {
    put: (id, input) => pipeline(input, createWriteStream(join(files, id), { flags: 'wx' })),
    read: async (id, start, end) => {
      const filename = join(files, id)
      await stat(filename)
      return createReadStream(filename, { start, end })
    },
    remove: async (id) => {
      try { await unlink(join(files, id)) } catch (error) {
        if (error.code !== 'ENOENT') throw error
      }
    },
  }
  return { db: dbApi, objects, close: () => db.close(), atomic(action) {
    db.exec('BEGIN IMMEDIATE')
    try {
      const result = action()
      db.exec('COMMIT')
      return result
    } catch (error) { db.exec('ROLLBACK'); throw error }
  } }
}

const pgSchema = `
  CREATE TABLE IF NOT EXISTS spaces (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL,
    ordering BIGINT GENERATED ALWAYS AS IDENTITY
  );
  CREATE TABLE IF NOT EXISTS nodes (
    id TEXT PRIMARY KEY, space TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
    type TEXT NOT NULL, title TEXT NOT NULL, x DOUBLE PRECISION NOT NULL, y DOUBLE PRECISION NOT NULL,
    content TEXT NOT NULL, ordering BIGINT GENERATED ALWAYS AS IDENTITY
  );
  CREATE TABLE IF NOT EXISTS edges (
    id TEXT PRIMARY KEY, space TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
    source TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
    target TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
    ordering BIGINT GENERATED ALWAYS AS IDENTITY, UNIQUE(space, source, target)
  );
  ALTER TABLE nodes ADD COLUMN IF NOT EXISTS width DOUBLE PRECISION,
    ADD COLUMN IF NOT EXISTS height DOUBLE PRECISION;
  ${entrySchema('ordering BIGINT GENERATED ALWAYS AS IDENTITY,')}
  CREATE TABLE IF NOT EXISTS files (
    id TEXT PRIMARY KEY, node TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
    name TEXT NOT NULL, type TEXT NOT NULL, size INTEGER NOT NULL,
    ordering BIGINT GENERATED ALWAYS AS IDENTITY
  );
  CREATE TABLE IF NOT EXISTS workspace_auth (
    id INTEGER PRIMARY KEY CHECK (id = 1), password_hash TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY, credential TEXT NOT NULL, expires BIGINT NOT NULL
  );
  ALTER TABLE files ADD COLUMN IF NOT EXISTS drive_id TEXT;
  CREATE TABLE IF NOT EXISTS imports (name TEXT PRIMARY KEY);
  CREATE TABLE IF NOT EXISTS file_deletions (id TEXT PRIMARY KEY);
  CREATE OR REPLACE FUNCTION moodboard_queue_file_deletion() RETURNS trigger
    LANGUAGE plpgsql SET search_path = moodboard AS $$
    BEGIN
      INSERT INTO file_deletions VALUES (old.id) ON CONFLICT DO NOTHING;
      RETURN old;
    END;
    $$;
  CREATE OR REPLACE TRIGGER queue_file_delete AFTER DELETE ON files
    FOR EACH ROW EXECUTE FUNCTION moodboard_queue_file_deletion();
  CREATE INDEX IF NOT EXISTS nodes_space ON nodes(space);
  CREATE INDEX IF NOT EXISTS files_node ON files(node);
  CREATE INDEX IF NOT EXISTS edges_source ON edges(source);
  CREATE INDEX IF NOT EXISTS edges_target ON edges(target);
`

function pgAccess(query) {
  function execute(sql, params) {
    let index = 0
    return query(sql.replace(/\browid\b/g, 'ordering').replaceAll('?', () => '$' + ++index), params)
  }
  return {
    run: async (sql, ...params) => (await execute(sql, params)).rowCount,
    one: async (sql, ...params) => (await execute(sql, params)).rows[0],
    all: async (sql, ...params) => (await execute(sql, params)).rows,
  }
}

function createObjects(origin, key, bucket) {
  const base = new URL('/storage/v1/', origin)
  async function request(path, options = {}) {
    const response = await fetch(new URL(path, base), {
      ...options, redirect: 'error', signal: AbortSignal.timeout(120_000),
      headers: { apikey: key, ...options.headers },
    })
    if (!response.ok) {
      const detail = await response.json().catch(() => null)
      const error = new Error(`Supabase Storage request failed (HTTP ${response.status}).`)
      error.missing = response.status === 404 || String(detail?.statusCode) === '404'
      throw error
    }
    return response
  }
  const bucketPath = encodeURIComponent(bucket)
  return {
    async check() {
      const response = await request(`bucket/${bucketPath}`)
      if ((await response.json()).public !== false) throw new Error('Set the Moodboard Storage bucket to private.')
    },
    async put(id, stream, size, type, upsert = false) {
      if (!size) stream.resume()
      try {
        const response = await request(`object/${bucketPath}/${id}`, {
          method: 'POST', duplex: 'half', body: size ? stream : undefined,
          headers: { 'Content-Type': type, 'Content-Length': String(size), 'x-upsert': String(upsert) },
        })
        await response.body?.cancel()
      } catch (error) {
        stream.resume()
        throw error
      }
    },
    async read(id, start, end, size) {
      const partial = start > 0 || end < size - 1
      const response = await request(`object/authenticated/${bucketPath}/${id}`, {
        headers: partial ? { Range: `bytes=${start}-${end}` } : {},
      })
      if (partial && response.status === 200) {
        // Some Storage gateways return the full object for a range request.
        const input = Readable.fromWeb(response.body)
        return Readable.from((async function* () {
          let offset = 0
          for await (const chunk of input) {
            const from = Math.max(start - offset, 0)
            const to = Math.min(end + 1 - offset, chunk.length)
            if (to > from) yield chunk.subarray(from, to)
            offset += chunk.length
            if (offset > end) return
          }
          throw new Error('Supabase Storage returned an incomplete object.')
        })())
      }
      if (partial && response.headers.get('content-range') !== `bytes ${start}-${end}/${size}`) {
        await response.body?.cancel()
        throw new Error('Supabase Storage did not return the requested byte range.')
      }
      return Readable.fromWeb(response.body)
    },
    async remove(id) {
      try {
        const response = await request(`object/${bucketPath}/${id}`, { method: 'DELETE' })
        await response.body?.cancel()
      } catch (error) {
        if (!error.missing) throw error
      }
    },
  }
}

async function importLegacy(client, objects, directory, maxUpload) {
  const localFile = join(directory, 'moodboard.sqlite')
  if (!existsSync(localFile) || process.env.MOODBOARD_IMPORT_LEGACY !== 'true') return
  const local = new DatabaseSync(localFile, { readOnly: true })
  try {
    const sized = local.prepare('PRAGMA table_info(nodes)').all().some(c => c.name === 'width')
    const tables = [
      ['spaces', 'id, name, description'],
      ['nodes', 'id, space, type, title, x, y, content' + (sized ? ', width, height' : '')],
      ['edges', 'id, space, source, target'],
      ['files', 'id, node, name, type, size'],
    ]
    if (local.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='entry_edges'").get()) {
      tables.push(['entry_edges', 'id, space, source, target, source_handle, target_handle'])
    }
    const db = pgAccess(client.query.bind(client))
    local.exec('BEGIN')
    const spaces = local.prepare('SELECT count(*) AS total FROM spaces').get().total
    if (!spaces || await db.one('SELECT 1 FROM imports WHERE name = ?', 'legacy-sqlite')) return
    for (const [table, columns] of tables) {
      const placeholders = columns.split(', ').map(() => '?').join(', ')
      for (const row of local.prepare(`SELECT ${columns} FROM ${table} ORDER BY rowid`).iterate()) {
        if (table === 'files') {
          if (await db.one('SELECT 1 FROM files WHERE id = ?', row.id)) continue
          const path = join(directory, 'files', row.id)
          if (!existsSync(path) || (await stat(path)).size !== row.size) {
            throw new Error('An attachment is missing or has changed in DATA_DIR/files. Restore the original file and retry.')
          }
          if (row.size > maxUpload) throw new Error('A local attachment exceeds the configured cloud upload limit. Keep the local data and check the bucket limit before retrying.')
          await objects.put(row.id, createReadStream(path), row.size, row.type, true)
        }
        await db.run(`INSERT INTO ${table} (${columns}) VALUES (${placeholders}) ON CONFLICT DO NOTHING`, ...Object.values(row))
      }
    }
    await db.run('INSERT INTO imports VALUES (?)', 'legacy-sqlite')
    return spaces
  } finally {
    local.close()
  }
}

export async function openStorage(directory, mode) {
  if (mode === 'local') return openLocal(directory)
  if (mode !== 'supabase') throw new Error('Set MOODBOARD_STORAGE to local or supabase.')
  const { SUPABASE_DATABASE_URL, SUPABASE_URL, SUPABASE_MOODBOARD_API, SUPABASE_STORAGE_BUCKET, SUPABASE_DATABASE_CA_FILE } = process.env
  if (!SUPABASE_DATABASE_URL || !SUPABASE_URL || !SUPABASE_MOODBOARD_API) {
    throw new Error('Set SUPABASE_URL, SUPABASE_DATABASE_URL and SUPABASE_MOODBOARD_API to enable Supabase.')
  }
  if (!SUPABASE_MOODBOARD_API.startsWith('sb_secret_')) throw new Error('SUPABASE_MOODBOARD_API must be the project secret key (sb_secret_…).')
  let origin
  let databaseUrl
  try {
    origin = new URL(SUPABASE_URL)
    databaseUrl = new URL(SUPABASE_DATABASE_URL)
  } catch {
    throw new Error('Check the Supabase project URL and Postgres URI.')
  }
  if (origin.protocol !== 'https:' || origin.pathname !== '/' || origin.username || origin.password || origin.search || origin.hash
    || !['postgres:', 'postgresql:'].includes(databaseUrl.protocol)) throw new Error('Use the HTTPS project URL and the Postgres connection URI.')
  for (const parameter of ['ssl', 'sslmode', 'sslrootcert', 'sslcert', 'sslkey', 'uselibpqcompat']) {
    databaseUrl.searchParams.delete(parameter)
  }
  const supabaseHost = /^(?:[^.]+\.pooler\.supabase\.com|db\.[^.]+\.supabase\.co)$/i.test(databaseUrl.hostname)
  const caFile = SUPABASE_DATABASE_CA_FILE || (supabaseHost ? new URL('./supabase-ca.crt', import.meta.url) : undefined)
  const pool = new pg.Pool({
    connectionString: databaseUrl.href,
    ssl: { rejectUnauthorized: true, ca: caFile ? await readFile(caFile) : undefined },
    max: 4, idleTimeoutMillis: 60_000, connectionTimeoutMillis: 10_000,
  })
  pool.on('error', (error) => console.error('Postgres connection lost:', error.code ?? error.name))
  const configured = new WeakSet()
  async function withClient(action) {
    const client = await pool.connect()
    try {
      if (!configured.has(client)) {
        await client.query('SET search_path TO moodboard')
        configured.add(client)
      }
      return await action(client)
    } finally { client.release() }
  }
  const bucket = SUPABASE_STORAGE_BUCKET || 'moodboard-files'
  const objects = createObjects(origin, SUPABASE_MOODBOARD_API, bucket)
  const maxUpload = Math.min(Number(process.env.MAX_UPLOAD_MB || 50), 50) * 1024 * 1024
  try {
    await objects.check()
    const imported = await withClient(async (client) => {
      await client.query('BEGIN')
      try {
        // Serialize initialization and the one-time import across backend instances.
        await client.query("SELECT pg_advisory_xact_lock(610306227)")
        await client.query('CREATE SCHEMA IF NOT EXISTS moodboard')
        await client.query(pgSchema)
        const count = await importLegacy(client, objects, directory, maxUpload)
        await splitCollections(pgAccess(client.query.bind(client)))
        await client.query('COMMIT')
        return count
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {})
        throw error
      }
    })
    if (imported) console.log(`Restored ${imported} local space(s) to Supabase.`)
  } catch (error) {
    await pool.end()
    if (error.code) throw new Error(`Supabase database setup failed (${error.code}). Check the project, Postgres URI, password, and network.`)
    throw error
  }
  const db = pgAccess((sql, params) => withClient(client => client.query(sql, params)))
  const readOriginal = objects.read.bind(objects)
  objects.read = async (id, start, end, size) => {
    const row = await db.one('SELECT drive_id FROM files WHERE id = ?', id)
    return row?.drive_id ? readDrive(row.drive_id, start, end, size) : readOriginal(id, start, end, size)
  }
  return { db, objects, async transaction(action) {
    return withClient(async client => {
      await client.query('BEGIN ISOLATION LEVEL SERIALIZABLE')
      try {
        const result = await action(pgAccess(client.query.bind(client)))
        await client.query('COMMIT')
        return result
      } catch (error) { await client.query('ROLLBACK'); throw error }
    })
  } }
}
