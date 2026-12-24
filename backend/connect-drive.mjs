import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { spawn } from 'node:child_process'
import { checkDrive, desktopClient, saveToken, scope } from './drive.mjs'

// This launcher verifies the current Windows user's credentials only.
delete process.env.GOOGLE_DRIVE_REFRESH_TOKEN

const state = randomBytes(32).toString('hex')
const server = createServer()
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const origin = 'http://127.0.0.1:' + server.address().port
try {
  const auth = await desktopClient(origin + '/')
  const { codeVerifier, codeChallenge } = await auth.generateCodeVerifierAsync()
  const url = auth.generateAuthUrl({ scope, state, access_type: 'offline', prompt: 'consent',
    code_challenge_method: 'S256', code_challenge: codeChallenge })
  const code = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), 300000)
    server.on('request', (req, res) => {
      const query = new URL(req.url, origin).searchParams
      if (req.headers.host !== new URL(origin).host || query.get('state') !== state) return res.writeHead(400).end()
      clearTimeout(timer)
      res.writeHead(200, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' })
      res.end('Return to the Moodboard terminal to check the result. You can close this tab.')
      if (query.get('code')) resolve(query.get('code'))
      else reject(new Error('denied'))
    })
    console.log('Choose your Google account in the browser. Waiting up to five minutes...')
    const browser = spawn('rundll32.exe', ['url.dll,FileProtocolHandler', url], { windowsHide: true, stdio: 'ignore' })
    browser.on('error', error => { clearTimeout(timer); reject(error) })
    browser.unref()
  })
  const { tokens } = await auth.getToken({ code, codeVerifier })
  if (!tokens.refresh_token || !tokens.scope?.split(' ').includes(scope)) throw new Error('missing permission')
  await saveToken(tokens.refresh_token)
  if (!await checkDrive()) throw new Error('Drive verification failed')
  console.log('Google Drive connected for this Windows account. No files have been uploaded.')
} catch {
  console.error('Connection failed. Check backend/data/google-client.json, your Google test user and Drive API access. See DRIVE-SETUP.md.')
  process.exitCode = 1
} finally { server.close() }
