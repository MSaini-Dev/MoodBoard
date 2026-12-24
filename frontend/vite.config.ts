import path from "node:path"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"
import type { Plugin } from "vite"

const pythonAssets: Plugin = {
  name: "python-assets",
  configureServer(server) {
    server.middlewares.use("/python", (_request, response, next) => {
      response.setHeader("Access-Control-Allow-Origin", "*")
      next()
    })
  },
  configurePreviewServer(server) {
    server.middlewares.use("/python", (_request, response, next) => {
      response.setHeader("Access-Control-Allow-Origin", "*")
      next()
    })
  },
}

export default defineConfig({
  plugins: [react(), tailwindcss(), pythonAssets],
  resolve: {
    alias: { "@": path.resolve(import.meta.dirname, "./src") },
  },
  server: {
    proxy: { "/api": { target: "http://127.0.0.1:4000", changeOrigin: true } },
  },
})
