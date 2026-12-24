import { copyFile, mkdir } from "node:fs/promises"

const directory = new URL("./public/python/", import.meta.url)
await mkdir(directory, { recursive: true })
await Promise.all([
  "pyodide.js", "pyodide.asm.mjs", "pyodide.asm.wasm", "pyodide-lock.json", "python_stdlib.zip",
].map((name) => copyFile(new URL(`./node_modules/pyodide/${name}`, import.meta.url), new URL(name, directory))))
