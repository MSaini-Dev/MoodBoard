import { subscribe } from 'node:diagnostics_channel'
import { basename } from 'node:path'

const role = basename(process.cwd())
const parent = Number(process.env.MOODBOARD_LAUNCHER_PID)
if (!['frontend', 'backend'].includes(role) || !Number.isSafeInteger(parent) || parent <= 0) {
  throw new Error('Use start.bat to launch Moodboard.')
}
const title = role === 'frontend' ? 'Moodboard Frontend' : 'Moodboard Backend'
process.title = title
console.log(`${title} | Port ${process.env.PORT} | Close either window to stop both servers.`)

// Windows may close the parent console without delivering a shutdown event.
setInterval(() => {
  try { process.kill(parent, 0) } catch { process.exit(0) }
}, 500).unref()

subscribe('http.server.response.finish', ({ request, response }) => {
  const path = request.url.split('?')[0]
  if (path === '/api/health' || path === '/health') return
  const route = path.startsWith('/api/') ? path.split('/')[2] : 'web'
  console.log(new Date().toLocaleTimeString(), request.method, route.replace(/[^a-z-]/gi, ''), response.statusCode)
})

await import(`./${role}/server.mjs`)
