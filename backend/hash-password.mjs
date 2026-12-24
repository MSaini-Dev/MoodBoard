import { createInterface, emitKeypressEvents } from 'node:readline'
import { hashPassword } from './auth.mjs'

export async function promptPassword(label = 'Choose a password (16 to 256 characters): ') {
  const { stdin, stderr } = process
  if (!stdin.isTTY) {
    const reader = createInterface({ input: stdin, terminal: false })
    const password = await new Promise((resolve) => {
      reader.once('line', resolve)
      reader.once('close', () => resolve(null))
    })
    reader.close()
    return password
  }

  const characters = []
  const wasRaw = stdin.isRaw
  emitKeypressEvents(stdin)
  stderr.write(label)
  stdin.setRawMode(true)
  try {
    return await new Promise((resolve) => {
      function finish(value) {
        stdin.off('keypress', onKey)
        stdin.off('end', onEnd)
        resolve(value)
      }
      function onEnd() { finish(null) }
      function onKey(text, key = {}) {
        if (key.ctrl && (key.name === 'c' || key.name === 'd')) return finish(null)
        if (key.name === 'return' || key.name === 'enter') return finish(characters.join(''))
        if (key.name === 'backspace') {
          if (characters.length) {
            characters.pop()
            stderr.write('\b \b')
          }
          return
        }
        if (text && !key.ctrl && !key.meta && !/[\u0000-\u001f\u007f]/u.test(text)) {
          const added = [...text]
          characters.push(...added)
          stderr.write('*'.repeat(added.length))
        }
      }
      stdin.on('keypress', onKey)
      stdin.once('end', onEnd)
      stdin.resume()
    })
  } finally {
    stdin.setRawMode(wasRaw)
    stdin.pause()
    stderr.write('\n')
  }
}

if (import.meta.main) {
  const password = await promptPassword()
  if (password === null) {
    process.exitCode = 1
  } else if (password.length < 16 || password.length > 256) {
    console.error('Use a password between 16 and 256 characters.')
    process.exitCode = 1
  } else {
    console.log(await hashPassword(password))
  }
}
