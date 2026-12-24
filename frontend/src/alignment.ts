import type { Node } from "@xyflow/react"

type Guide = { at: number; start: number; end: number; shift: number }
export type Guides = { vertical?: Guide; horizontal?: Guide }

function box(node: Node) {
  const { x, y } = node.position
  return {
    left: x, top: y,
    right: x + (node.measured?.width ?? node.width ?? 0),
    bottom: y + (node.measured?.height ?? node.height ?? 0),
  }
}

// Work in canvas coordinates, but keep the attraction radius constant on screen.
export function alignment(nodes: Node[], moving: Node[], zoom: number): Guides {
  if (!moving.length) return {}
  const ids = new Set(moving.map(node => node.id))
  const group = box(moving[0])
  for (const node of moving.slice(1)) {
    const b = box(node)
    group.left = Math.min(group.left, b.left)
    group.right = Math.max(group.right, b.right)
    group.top = Math.min(group.top, b.top)
    group.bottom = Math.max(group.bottom, b.bottom)
  }
  const guides: Guides = {}
  const threshold = 6 / zoom
  function consider(axis: keyof Guides, from: number, at: number, start: number, end: number) {
    const shift = at - from
    const current = guides[axis]
    if (Math.abs(shift) > threshold) return
    if (current && (Math.abs(current.shift) < Math.abs(shift) ||
      (Math.abs(current.shift) === Math.abs(shift) && current.end - current.start <= end - start))) return
    guides[axis] = { at, start, end, shift }
  }
  for (const node of nodes) {
    if (ids.has(node.id) || node.hidden) continue
    const b = box(node)
    const top = Math.min(group.top, b.top), bottom = Math.max(group.bottom, b.bottom)
    const left = Math.min(group.left, b.left), right = Math.max(group.right, b.right)
    if (Math.max(group.top - b.bottom, b.top - group.bottom) < 480 / zoom) {
      consider("vertical", (group.left + group.right) / 2, (b.left + b.right) / 2, top, bottom)
      consider("vertical", group.left, b.left, top, bottom)
      consider("vertical", group.right, b.right, top, bottom)
      consider("vertical", group.left, b.right, top, bottom)
      consider("vertical", group.right, b.left, top, bottom)
    }
    if (Math.max(group.left - b.right, b.left - group.right) < 480 / zoom) {
      consider("horizontal", (group.top + group.bottom) / 2, (b.top + b.bottom) / 2, left, right)
      consider("horizontal", group.top, b.top, left, right)
      consider("horizontal", group.bottom, b.bottom, left, right)
      consider("horizontal", group.top, b.bottom, left, right)
      consider("horizontal", group.bottom, b.top, left, right)
    }
  }
  return guides
}
