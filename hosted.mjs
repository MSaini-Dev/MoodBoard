import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const publicPort = process.env.PORT || '10000'
const backendPort = publicPort === '4000' ? '4001' : '4000'
const backend = spawn(process.execPath, [fileURLToPath(new URL('./backend/server.mjs', import.meta.url))], {
  env: { ...process.env, HOST: '127.0.0.1', PORT: backendPort },
  stdio: 'inherit',
})
const frontend = spawn(process.execPath, [fileURLToPath(new URL('./frontend/server.mjs', import.meta.url))], {
  env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, HOST: '0.0.0.0', PORT: publicPort, BACKEND_URL: `http://127.0.0.1:${backendPort}` },
  stdio: 'inherit',
})

let stopping = false
function stop(exitCode) {
  if (stopping) return
  stopping = true
  process.exitCode = exitCode
  for (const child of [backend, frontend]) {
    if (child.exitCode === null && child.signalCode === null) child.kill()
  }
}

for (const [name, child] of [['Backend', backend], ['Frontend', frontend]]) {
  child.on('error', error => {
    console.error(`${name} failed to start:`, error.code ?? error.name)
    stop(1)
  })
  child.on('exit', (code, signal) => {
    if (!stopping) console.error(`${name} exited (${code ?? signal}).`)
    stop(1)
  })
}
process.on('SIGINT', () => stop(0))
process.on('SIGTERM', () => stop(0))
