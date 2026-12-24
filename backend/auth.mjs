import { createHash, randomBytes, scrypt as deriveKey, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'

const scrypt = promisify(deriveKey)
const options = { N: 131072, r: 8, p: 1, maxmem: 192 * 1024 * 1024 }
const lifetime = 7 * 24 * 60 * 60
const cookieName = 'moodboard_session'

export async function hashPassword(password) {
  const salt = randomBytes(16).toString('hex')
  const key = await scrypt(password, salt, 64, options)
  return `scrypt:${salt}:${key.toString('hex')}`
}

export function createAuth(db, passwordHash, secure) {
  if (!/^scrypt:[a-f0-9]{32}:[a-f0-9]{128}$/.test(passwordHash ?? '')) {
    throw new Error('Set MOODBOARD_PASSWORD_HASH using npm run hash-password.')
  }
  const [, salt, key] = passwordHash.split(':')
  const expected = Buffer.from(key, 'hex')
  const digest = (value) => createHash('sha256').update(value).digest('hex')
  const credential = digest(passwordHash)
  const cookie = (token, age) => `${cookieName}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${secure ? '; Secure' : ''}`
  const tokenFrom = (request) => request.headers.cookie?.match(/(?:^|;\s*)moodboard_session=([a-f0-9]{64})(?:;|$)/)?.[1]
  let failures = []
  let checking = false

  return {
    async authenticated(request) {
      const token = tokenFrom(request)
      return Boolean(token && await db.one('SELECT 1 FROM sessions WHERE id = ? AND credential = ? AND expires > ?', digest(token), credential, Date.now()))
    },
    async login(password) {
      if (typeof password !== 'string' || password.length > 256) return { status: 401 }
      const now = Date.now()
      failures = failures.filter((time) => time > now - 60_000)
      if (checking || failures.length >= 8) return { status: 429 }
      checking = true
      try {
        const actual = await scrypt(password, salt, 64, options)
        if (!timingSafeEqual(expected, actual)) {
          failures.push(now)
          return { status: 401 }
        }
        failures = []
        const token = randomBytes(32).toString('hex')
        await db.run('DELETE FROM sessions WHERE expires <= ? OR credential != ?', now, credential)
        await db.run('INSERT INTO sessions VALUES (?, ?, ?)', digest(token), credential, now + lifetime * 1000)
        return { status: 200, cookie: cookie(token, lifetime) }
      } finally {
        checking = false
      }
    },
    async logout(request) {
      const token = tokenFrom(request)
      if (token) await db.run('DELETE FROM sessions WHERE id = ?', digest(token))
      return cookie('', 0)
    },
  }
}
