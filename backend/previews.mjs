import sharp from 'sharp'
import { pipeline } from 'node:stream/promises'

// IDs are immutable. Keep only compressed previews, never the source files.
const cache = new Map()
const pending = new Map()
const waiting = []
let available = 2
let bytes = 0

async function generate(objects, file) {
  if (available) available--
  else await new Promise(resolve => waiting.push(resolve))
  try {
    const image = sharp({ limitInputPixels: 64_000_000, pages: 1 })
      .autoOrient()
      .resize(480, 384, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 78, effort: 2 })
    const source = await objects.read(file.id, 0, file.size - 1, file.size)
    await pipeline(source, image)
    const data = await image.toBuffer()
    cache.set(file.id, data)
    bytes += data.length
    while (bytes > 16 * 1024 * 1024 || cache.size > 1000) {
      const oldest = cache.keys().next().value
      bytes -= cache.get(oldest).length
      cache.delete(oldest)
    }
    return data
  } finally {
    const next = waiting.shift()
    if (next) next()
    else available++
  }
}

export function preview(objects, file) {
  const hit = cache.get(file.id)
  if (hit) {
    cache.delete(file.id)
    cache.set(file.id, hit)
    return hit
  }
  if (!pending.has(file.id)) {
    pending.set(file.id, generate(objects, file).finally(() => pending.delete(file.id)))
  }
  return pending.get(file.id)
}
