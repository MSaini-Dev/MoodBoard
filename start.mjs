import { spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { createConnection, createServer } from 'node:net'
import { join } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { setTimeout as delay } from 'node:timers/promises'

const root = import.meta.dirname
const backend = join(root, 'backend')
const frontend = join(root, 'frontend')
const loopback = '127.0.0.1'
const children = new Set()
let stopping = false
let launcher

function stop() {
  stopping = true
  launcher?.close()
  for (const child of children) child.kill()
}
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
process.on('SIGHUP', stop)

function spawnLocal(command, args, cwd, env = process.env, newConsole = false) {
  const child = spawn(command, args, { cwd, env, stdio: 'inherit', windowsHide: !newConsole, windowsVerbatimArguments: newConsole })
  children.add(child)
  const done = new Promise((resolve, reject) => {
    child.once('error', (error) => {
      children.delete(child)
      reject(error)
    })
    child.once('exit', (code) => {
      children.delete(child)
      resolve(code)
    })
  })
  return { child, done }
}

async function npm(cwd, args, env) {
  const windows = process.platform === 'win32'
  const command = windows ? (process.env.ComSpec || 'cmd.exe') : 'npm'
  const call = windows ? ['/d', '/c', 'npm.cmd', ...args] : args
  if (await spawnLocal(command, call, cwd, env).done !== 0) {
    throw new Error(`npm ${args.join(' ')} failed in ${cwd}.`)
  }
}

function configuredPort(value, fallback) {
  const port = Number(value || fallback)
  if (!Number.isInteger(port) || port <= 0 || port > 65535) throw new Error('Local server ports must be integers from 1 to 65535.')
  return port
}

async function checkPort(port) {
  const probe = createServer()
  await new Promise((resolve, reject) => {
    probe.once('error', () => reject(new Error(`Port ${port} is unavailable. Close the app using it or select another Moodboard port.`)))
    probe.listen(port, loopback, () => probe.close(resolve))
  })
}

async function ready(url, service) {
  const exited = service.done.then(() => { throw new Error('A server stopped before it was ready.') })
  const check = async () => {
    const deadline = Date.now() + 10 * 60_000
    while (!stopping && Date.now() < deadline) {
      const response = await fetch(url, { signal: AbortSignal.timeout(1000) }).catch(() => null)
      if (response?.ok) return
      await delay(300)
    }
    if (!stopping) throw new Error('Timed out waiting for the server to become ready.')
  }
  await Promise.race([exited, check()])
}

async function chooseStorage(args) {
  const requested = args.includes('local') ? 'local' : process.env.MOODBOARD_STORAGE || 'supabase'
  if (!['local', 'supabase'].includes(requested)) throw new Error('MOODBOARD_STORAGE must be local or supabase.')
  if (requested === 'local') return requested
  const missing = ['SUPABASE_URL', 'SUPABASE_DATABASE_URL', 'SUPABASE_MOODBOARD_API'].filter((key) => !process.env[key])
  if (!missing.length) return requested
  console.log(`Supabase setup is missing ${missing.join(', ')}. See START.md.`)
  if (!process.stdin.isTTY) throw new Error('Run start.bat local to use the local SQLite database.')
  const reader = createInterface({ input: process.stdin, output: process.stdout })
  try {
    const answer = await reader.question('Type LOCAL to start with SQLite for now, or press Enter to exit: ')
    return answer.trim().toUpperCase() === 'LOCAL' ? 'local' : null
  } finally { reader.close() }
}

// The pipe lives only as long as the launcher. A second click asks the original
// launcher to open its own browser URL, even during first-time password setup.
async function claimLauncher(name, reopen, open) {
  const pipe = '\\\\.\\pipe\\moodboard-' + createHash('sha256').update(name).digest('hex')
  const listener = createServer((socket) => {
    socket.on('error', () => {})
    socket.setTimeout(2000, () => socket.destroy())
    socket.once('data', (message) => {
      if (message.toString() === 'open') void reopen().catch(console.error)
      socket.end()
    })
  })
  try {
    await new Promise((resolve, reject) => {
      listener.once('error', reject)
      listener.listen(pipe, resolve)
    })
    launcher = listener
    return true
  } catch (error) {
    if (error.code !== 'EADDRINUSE') throw error
    await new Promise((resolve, reject) => {
      const socket = createConnection(pipe, () => socket.end(open ? 'open' : 'check'))
      socket.once('error', reject)
      socket.once('end', resolve)
      socket.resume()
    })
    console.log('Moodboard is already starting or running.')
    return false
  }
}

async function start() {
  if (Number(process.versions.node.split('.')[0]) < 24) throw new Error('Use Node.js 24 or newer.')
  const args = process.argv.slice(2)
  for (const file of [join(backend, '.env'), join(root, '.env')]) {
    if (existsSync(file)) process.loadEnvFile(file)
  }
  const mode = await chooseStorage(args)
  if (!mode || stopping) return
  const serverPort = configuredPort(process.env.MOODBOARD_BACKEND_PORT, 4000)
  const webPort = configuredPort(process.env.MOODBOARD_FRONTEND_PORT, 3000)
  if (serverPort === webPort) throw new Error('The frontend and backend need different ports.')
  const windows = process.platform === 'win32'
  const webUrl = `http://${loopback}:${webPort}`
  const setupKey = randomBytes(32).toString('hex')
  let running = false
  let open = windows && !args.includes('--no-open')
  async function openBoard() {
    if (!running) { open = true; return }
    const session = await fetch(`${webUrl}/api/session`).then(response => response.json())
    const target = session.needsSetup ? `${webUrl}/#setup=${setupKey}` : webUrl
    const browser = spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/c', 'start', '""', target], {
      stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true,
    })
    browser.on('error', () => {})
    browser.unref()
  }
  if (windows && !await claimLauncher(`${root.toLowerCase()}:${mode}:${serverPort}:${webPort}`, openBoard, open)) return
  await Promise.all([checkPort(serverPort), checkPort(webPort)])
  const uiEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GOOGLE_|^SUPABASE_|^MOODBOARD_(?:PASSWORD_HASH|LOCAL_KEY)$/i.test(key)))
  if (['pg', 'sharp', 'google-auth-library'].some(pkg => !existsSync(join(backend, 'node_modules', pkg, 'package.json')))) await npm(backend, ['ci'], uiEnv)
  if (!existsSync(join(frontend, 'node_modules', 'vite', 'package.json'))) await npm(frontend, ['ci'], uiEnv)
  await npm(frontend, ['run', 'build'], uiEnv)
  if (stopping) return
  const serverUrl = `http://${loopback}:${serverPort}`
  const localKey = randomBytes(32).toString('hex')
  const entry = join(root, 'local-server.mjs')
  const server = spawnLocal(process.execPath, [entry], backend, {
    ...process.env, HOST: loopback, PORT: String(serverPort), MOODBOARD_STORAGE: mode, MOODBOARD_DEVICE: mode === 'supabase' ? 'true' : 'false', MOODBOARD_LOCAL_KEY: localKey,
    MOODBOARD_LAUNCHER_PID: String(process.pid),
    COOKIE_SECURE: 'false', MOODBOARD_SETUP_KEY: setupKey,
  })
  const webEnv = {
    ...uiEnv, HOST: loopback, PORT: String(webPort), BACKEND_URL: serverUrl, MOODBOARD_LOCAL_KEY: localKey,
    MOODBOARD_LAUNCHER_PID: String(process.pid),
  }
  const web = windows
    ? spawnLocal(process.env.ComSpec || 'cmd.exe', ['/d', '/c', 'start', '"Moodboard Frontend"', '/wait', 'node.exe', '..\\local-server.mjs'], frontend, webEnv, true)
    : spawnLocal(process.execPath, [entry], frontend, webEnv)
  await ready(`${serverUrl}/api/health`, server)
  if (stopping) return
  await ready(`${webUrl}/api/health`, web)
  if (stopping) return
  running = true
  console.log(`\nMoodboard is ready at ${webUrl} (${mode === 'supabase' ? 'local SQLite with selective sync' : 'local SQLite'}). Press Ctrl+C to stop both servers.\n`)
  if (open) await openBoard()
  await Promise.race([server.done, web.done])
  console.log('Stopping both Moodboard servers.')
}

try { await start() } catch (error) {
  if (!stopping) {
    console.error(error.message)
    process.exitCode = 1
  }
} finally { stop() }
