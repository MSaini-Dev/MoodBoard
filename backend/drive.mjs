import { OAuth2Client } from 'google-auth-library'
import { readFile, writeFile, mkdir, rename } from 'node:fs/promises'
import { existsSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { spawn } from 'node:child_process'

const directory = join(import.meta.dirname, 'data')
const clientFile = join(directory, 'google-client.json')
const tokenFile = join(directory, 'drive-token.dat')
export const scope = 'https://www.googleapis.com/auth/drive.file'
export const configured = () => Boolean(process.env.GOOGLE_DRIVE_REFRESH_TOKEN || existsSync(tokenFile))

// Protect the locally issued refresh token with the signed-in Windows account.
function protect(value, decrypt = false) {
  if (process.platform !== 'win32') throw new Error('Use server environment variables outside Windows.')
  const script = `$ErrorActionPreference="Stop"; Add-Type -AssemblyName System.Security
    $inputBytes=[Convert]::FromBase64String([Console]::In.ReadToEnd())
    $outputBytes=[Security.Cryptography.ProtectedData]::${decrypt ? 'Unprotect' : 'Protect'}($inputBytes,$null,'CurrentUser')
    [Console]::Write([Convert]::ToBase64String($outputBytes))`
  return new Promise((resolve, reject) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true })
    let output = ''
    child.stdout.on('data', chunk => { output += chunk })
    child.stderr.resume()
    child.on('error', reject)
    child.on('close', code => code ? reject(new Error('Windows credential protection failed.')) : resolve(Buffer.from(output, 'base64')))
    child.stdin.end(value.toString('base64'))
  })
}

export async function desktopClient(redirect) {
  const { installed } = JSON.parse(await readFile(clientFile, 'utf8'))
  if (!installed?.client_id || !installed.client_secret) throw new Error('Download a Desktop app OAuth client.')
  return new OAuth2Client(installed.client_id, installed.client_secret, redirect)
}

export async function saveToken(token) {
  await mkdir(directory, { recursive: true })
  await writeFile(tokenFile + '.tmp', await protect(Buffer.from(token)), { mode: 0o600 })
  await rename(tokenFile + '.tmp', tokenFile)
}

let cached
async function client() {
  const refresh = process.env.GOOGLE_DRIVE_REFRESH_TOKEN
  const stamp = refresh ? 'server' : statSync(tokenFile).mtimeMs
  if (cached?.stamp === stamp) return cached.auth
  const auth = refresh ? new OAuth2Client(process.env.GOOGLE_DRIVE_CLIENT_ID, process.env.GOOGLE_DRIVE_CLIENT_SECRET) : await desktopClient()
  auth.setCredentials({ refresh_token: refresh || (await protect(await readFile(tokenFile), true)).toString() })
  cached = { stamp, auth }
  return auth
}

const api = 'https://www.googleapis.com/drive/v3/files'
async function request(auth, url, options = {}) {
  const { token } = await auth.getAccessToken()
  const response = await fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(180000),
    headers: { ...options.headers, Authorization: 'Bearer ' + token } })
  if (!response.ok) {
    await response.body?.cancel()
    throw new Error('Drive request failed (' + response.status + ')')
  }
  return response
}

export async function checkDrive() {
  const response = await request(await client(), api + '?pageSize=1&fields=kind')
  return (await response.json()).kind === 'drive#fileList'
}

async function find(auth, query) {
  const result = await request(auth, api + '?' + new URLSearchParams({ q: 'trashed=false and ' + query, fields: 'files(id,size)', pageSize: '1' }))
  return (await result.json()).files[0]
}

export async function uploadDrive(file, source) {
  const auth = await client()
  let folder = await find(auth, "mimeType='application/vnd.google-apps.folder' and appProperties has { key='moodboardFolder' and value='v1' }")
  if (!folder) {
    const res = await request(auth, api, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Moodboard', mimeType: 'application/vnd.google-apps.folder', appProperties: { moodboardFolder: 'v1' } }) })
    folder = await res.json()
  }
  if (!/^[\w-]+$/.test(file.id)) throw new Error('Invalid file identifier.')
  const old = await find(auth, `'${folder.id}' in parents and appProperties has { key='moodboardFile' and value='${file.id}' }`)
  if (old && Number(old.size) === file.size) return old.id
  const session = await request(auth, 'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Upload-Content-Type': file.type, 'X-Upload-Content-Length': String(file.size) },
    body: JSON.stringify({ name: file.name, parents: [folder.id], appProperties: { moodboardFile: file.id } }),
  })
  const location = new URL(session.headers.get('location'))
  if (location.protocol !== 'https:' || !location.hostname.endsWith('.googleapis.com')) throw new Error('Invalid Drive upload location.')
  const result = await request(auth, location, {
    method: 'PUT', duplex: 'half', body: file.size ? await source() : Buffer.alloc(0),
    headers: { 'Content-Type': file.type, 'Content-Length': String(file.size) },
  })
  const { id } = await result.json()
  if (!id) throw new Error('No Drive file ID.')
  return id
}

export async function readDrive(id, start, end, size) {
  if (!/^[\w-]+$/.test(id)) throw new Error('Invalid Drive reference.')
  const partial = start > 0 || end < size - 1
  const result = await request(await client(), api + '/' + id + '?alt=media', {
    headers: partial ? { Range: `bytes=${start}-${end}` } : {},
  })
  if (partial && result.headers.get('content-range') !== `bytes ${start}-${end}/${size}`) {
    await result.body?.cancel()
    throw new Error('Invalid Drive range.')
  }
  return Readable.fromWeb(result.body)
}
