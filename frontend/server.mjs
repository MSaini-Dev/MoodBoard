import { createReadStream } from "node:fs"
import { stat } from "node:fs/promises"
import { createServer, request as httpRequest } from "node:http"
import { request as httpsRequest } from "node:https"
import { extname, resolve, sep } from "node:path"
import { fileURLToPath } from "node:url"

const port = Number(process.env.PORT || 3000)
const host = process.env.HOST || "0.0.0.0"
const localKey = process.env.MOODBOARD_LOCAL_KEY
const upstream = new URL(process.env.BACKEND_URL || "http://127.0.0.1:4000")
if (!["http:", "https:"].includes(upstream.protocol) || upstream.pathname !== "/"
  || upstream.username || upstream.password || upstream.search || upstream.hash) {
  throw new Error("BACKEND_URL must be an HTTP(S) origin.")
}
if (localKey && (host !== "127.0.0.1" || upstream.protocol !== "http:" || upstream.hostname !== "127.0.0.1"
  || !/^[a-f0-9]{64}$/.test(localKey))) {
  throw new Error("Local access requires loopback servers and a launcher key.")
}
const localHosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`])
const requestUpstream = upstream.protocol === "https:" ? httpsRequest : httpRequest
const publicDirectory = fileURLToPath(new URL("./dist", import.meta.url))
const mime = new Map(Object.entries({
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".map": "application/json",
  ".wasm": "application/wasm",
  ".zip": "application/zip",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
}))

function proxy(incoming, outgoing, path) {
  const headers = { ...incoming.headers, host: upstream.host }
  delete headers.connection
  delete headers["proxy-connection"]
  delete headers["x-moodboard-local-key"]
  if (localKey) headers["x-moodboard-local-key"] = localKey
  const proxied = requestUpstream(upstream, { path, method: incoming.method, headers }, (response) => {
    outgoing.writeHead(response.statusCode ?? 502, response.headers)
    response.on("error", () => outgoing.destroy())
    response.pipe(outgoing)
  })
  proxied.setTimeout(localKey && path.startsWith("/api/sync/") ? 1_800_000 : 120_000, () => proxied.destroy(new Error("Backend request timed out")))
  proxied.on("error", () => {
    if (outgoing.destroyed) return
    if (outgoing.headersSent) outgoing.destroy()
    else outgoing.writeHead(502, { "Content-Type": "application/json", "Cache-Control": "no-store" })
      .end(JSON.stringify({ error: "The Moodboard backend is unavailable." }))
  })
  outgoing.on("close", () => { if (!outgoing.writableEnded) proxied.destroy() })
  incoming.on("error", () => proxied.destroy())
  incoming.pipe(proxied)
}

createServer(async (incoming, outgoing) => {
  outgoing.setHeader("X-Content-Type-Options", "nosniff")
  outgoing.setHeader("Referrer-Policy", "same-origin")
  outgoing.setHeader("X-Frame-Options", "DENY")
  if (localKey && !localHosts.has(incoming.headers.host)) return outgoing.writeHead(403).end()
  let url
  let pathname
  try {
    url = new URL(incoming.url, "http://localhost")
    pathname = decodeURIComponent(url.pathname)
  } catch {
    return outgoing.writeHead(400).end()
  }
  if (url.pathname.startsWith("/api/")) {
    const { origin, "sec-fetch-site": site } = incoming.headers
    if (localKey && ((origin && origin !== `http://${incoming.headers.host}`) || site === "cross-site" || site === "same-site")) {
      return outgoing.writeHead(403, { "Cache-Control": "no-store" }).end()
    }
    return proxy(incoming, outgoing, url.pathname + url.search)
  }
  if (!["GET", "HEAD"].includes(incoming.method)) return outgoing.writeHead(405).end()
  if (pathname === "/health") return outgoing.writeHead(200, { "Content-Type": "text/plain" }).end("ok")
  const asset = pathname.startsWith("/assets/")
  const python = pathname.startsWith("/python/")
  if (python && !/^\/python\/[a-z0-9_.-]+$/i.test(pathname)) return outgoing.writeHead(404).end()
  const path = resolve(publicDirectory, "." + pathname)
  if (path !== publicDirectory && !path.startsWith(publicDirectory + sep)) return outgoing.writeHead(404).end()
  try {
    const file = asset || python ? path : resolve(publicDirectory, "index.html")
    const info = await stat(file)
    if (!info.isFile()) return outgoing.writeHead(404).end()
    if (python) outgoing.setHeader("Access-Control-Allow-Origin", "*")
    outgoing.writeHead(200, {
      "Content-Type": mime.get(extname(file)) ?? "application/octet-stream",
      "Content-Length": info.size,
      "Cache-Control": asset ? "public, max-age=31536000, immutable" : "no-cache",
    })
    if (incoming.method === "HEAD") return outgoing.end()
    const stream = createReadStream(file)
    stream.on("error", () => outgoing.destroy())
    outgoing.on("close", () => stream.destroy())
    stream.pipe(outgoing)
  } catch {
    outgoing.writeHead(404).end()
  }
}).listen(port, host, () => console.log(`Moodboard frontend listening on ${port}`))
