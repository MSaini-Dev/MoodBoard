import { Box, Blocks, Cloud, Database, Folder, GitBranch, Globe, Heart, Hexagon, Layers, LayoutGrid, Lock, Rocket, Server, Star, Triangle, Zap } from "lucide-react"
import { Camera, CheckSquare2, Code2, File as FileIcon, FileText, Film, KeyRound, List, NotebookPen, Palette, Pilcrow, Type } from "lucide-react"

export const icons = { Box, Triangle, Cloud, Globe, Server, Database, GitBranch, Rocket, Hexagon, Folder, Star, Heart, Lock, Zap, Blocks, Layers }
export type Project = { id: string; name: string; platform: string; url: string; status: string }
export type Swatch = { id: string; value: string }
export const nodeTypes = {
  text: { label: "Text", icon: Type },
  custom: { label: "Custom node", icon: Box },
  apps: { label: "App", icon: LayoutGrid },
  todo: { label: "To-do", icon: CheckSquare2 },
  list: { label: "List item", icon: List },
  pairs: { label: "Key-value pair", icon: KeyRound },
  gallery: { label: "Photo", icon: Camera },
  video: { label: "Video", icon: Film },
  pdf: { label: "PDF", icon: FileText },
  markdown: { label: "Markdown", icon: Pilcrow },
  palette: { label: "Color", icon: Palette },
  code: { label: "Code", icon: Code2 },
  notebook: { label: "Python notebook", icon: NotebookPen },
  file: { label: "File", icon: FileIcon },
}

export type NodeKind = keyof typeof nodeTypes
export type Space = { id: string; name: string; description: string }
export type Item = { id: string; text: string; category: string; done: boolean }
export type Attachment = { id: string; name: string; size: number; type: string }
export type Content = {
  tags?: string[]
  icon?: keyof typeof icons
  apps?: Project[]
  pairs?: { id: string; key: string; value: string }[]
  text?: string
  fontSize?: number
  textAlign?: "left" | "center" | "right"
  textColor?: string
  bold?: boolean
  items?: Item[]
  categories?: string[]
  colors?: Swatch[]
  language?: "javascript" | "python"
}
export type BoardNode = {
  id: string
  space: string
  type: NodeKind
  title: string
  x: number
  y: number
  width?: number | null
  height?: number | null
  content: Content
  files: Attachment[]
}
export type BoardEdge = { id: string; source: string; target: string; sourceHandle?: string; targetHandle?: string }
export type Board = { nodes: BoardNode[]; edges: BoardEdge[] }
export const fileUrl = (id: string, download = false) => `/api/files/${id}${download ? "?download=1" : ""}`
export const errorText = (error: unknown) => error instanceof Error ? error.message : "Something went wrong."

export async function api<T>(path: string, method = "GET", data?: unknown): Promise<T> {
  const file = data instanceof File ? data : undefined
  const headers: Record<string, string> = { "X-Moodboard-Request": "1" }
  if (file) {
    headers["Content-Type"] = "application/octet-stream"
    headers["X-File-Name"] = encodeURIComponent(file.name)
  } else if (data !== undefined) {
    headers["Content-Type"] = "application/json"
  }
  const response = await fetch(`/api${path}`, {
    method,
    headers,
    body: file ?? (data === undefined ? undefined : JSON.stringify(data)),
  })
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    if (response.status === 401 && path !== "/session") window.dispatchEvent(new Event("moodboard-session-expired"))
    throw new Error(body?.error || `Request failed (${response.status}).`)
  }
  if (method !== "GET" && !path.startsWith("/sync") && path !== "/session") window.dispatchEvent(new Event("moodboard-local-change"))
  return response.json()
}

const searchIndex = new WeakMap<BoardNode, string>()

export function matches(node: BoardNode, terms: string[]) {
  const { content, files, title, type } = node
  return terms.every((term) => {
    if (term.startsWith("#")) return content.tags?.some((tag) => tag.toLowerCase() === term.slice(1))
    let text = searchIndex.get(node)
    if (text === undefined) {
      text = [title, nodeTypes[type].label, type, content.text, content.language,
        ...files.map((file) => file.name), ...(content.tags ?? []), ...(content.colors ?? []).map(c => c.value),
        ...(content.apps ?? []).flatMap(a => [a.name, a.url, a.platform, a.status]),
        ...(content.categories ?? []), ...(content.items ?? []).flatMap((item) => [item.text, item.category]),
        ...(content.pairs ?? []).flatMap((pair) => [pair.key, pair.value]),
      ].join("\n").toLowerCase()
      searchIndex.set(node, text)
    }
    return text.includes(term)
  })
}

export const fileKinds: Partial<Record<NodeKind, string>> = {
  gallery: ".jpg,.jpeg,.png,.webp,.gif,.avif,.bmp",
  video: ".mp4,.webm,.mov,.ogv",
  pdf: ".pdf",
  file: "*",
}

export function textStyle(content: Content) {
  return {
    fontSize: content.fontSize ?? 28,
    color: content.textColor ?? "#fafafa",
    textAlign: content.textAlign ?? "center",
    fontWeight: (content.bold ?? true) ? 700 : 400,
    lineHeight: 1.25,
  }
}
