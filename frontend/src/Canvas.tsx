import { createContext, lazy, memo, Suspense, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react"
import { Background, BackgroundVariant, Handle, MarkerType, NodeResizer, Position, ReactFlow, ReactFlowProvider, useEdgesState, useNodesState, useReactFlow, useUpdateNodeInternals, useViewport } from "@xyflow/react"
import type { Connection, Edge, Node, NodeProps, Viewport, XYPosition } from "@xyflow/react"
import { ArrowDownToLine, ArrowRight, Box, ChevronDown, Crosshair, Link2, Minus, Pencil, Plus, Search, Trash2, Type, Unlink2, X } from "lucide-react"
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Card } from "@/components/ui/card"
import { InlineRows } from "./Inline"
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuLabel, ContextMenuSeparator, ContextMenuSub, ContextMenuSubContent, ContextMenuSubTrigger, ContextMenuTrigger } from "@/components/ui/context-menu"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { api, errorText, fileUrl, fileKinds, icons, matches, nodeTypes, textStyle } from "./board"
import type { Board, BoardEdge, BoardNode, Content, NodeKind, Space } from "./board"

import { alignment, type Guides } from "./alignment"

const NodeEditor = lazy(() => import("./NodeEditor"))

type FlowNode = Node<BoardNode, "board">
type Geometry = XYPosition & { width?: number; height?: number }
type NodeActions = {
  edit: (node: BoardNode, rename?: boolean) => void
  remove: (node: BoardNode) => void
  link: (id: string) => void
  add: (kind: NodeKind, position?: XYPosition, source?: string) => void
  resize: (id: string, rect: Geometry) => void
  upload: (id: string, file: File) => Promise<void>
  save: (node: BoardNode, content: Content) => void
}
const Actions = createContext<NodeActions | null>(null)
const kinds = Object.entries(nodeTypes) as [NodeKind, (typeof nodeTypes)[NodeKind]][]
const edgeStyle = { stroke: "#a1a1aa", strokeWidth: 1.7 }
const flowEdge = (edge: BoardEdge): Edge => ({
  sourceHandle: "node", targetHandle: "node", ...edge, type: "default", style: edgeStyle,
  zIndex: 1001, // Keep arrows above cards even when React Flow raises a selected node to 1000.
  markerEnd: { type: MarkerType.ArrowClosed, color: edgeStyle.stroke, width: 16, height: 16 },
})
const flowNode = (node: BoardNode): FlowNode => ({
  id: node.id, type: "board", position: { x: node.x, y: node.y }, data: node,
  width: node.width ?? (node.type === "text" ? undefined : 256), height: node.height ?? (node.type === "palette" ? 128 : undefined),
  ariaLabel: node.title,
})

function NodePreview({ node }: { node: BoardNode }) {
  const { save, upload } = useContext(Actions)!
  const picker = useRef<HTMLInputElement>(null)
  const [uploading, setUploading] = useState(false)
  const commit = (next: Content) => save(node, next)
  const { type, content, files } = node
  const video = type === "video" ? files.find((file) => file.type.startsWith("video/")) : undefined
  const rows = ["apps", "todo", "list", "pairs"].includes(type)
  return <div className="grid gap-2">
    {video && <video src={fileUrl(video.id)} controls preload="none" className="nodrag nopan w-full rounded-md" />}
    {type === "todo" && <h2 className="sticky -top-3 z-10 -mt-3 border-b bg-card pt-3 pb-2 text-sm font-semibold break-words">{node.title}</h2>}
    {rows && <InlineRows node={node} save={commit} />}
    {(type === "markdown" || type === "code") && content.text && <pre className="whitespace-pre-wrap break-words rounded-md bg-background/70 p-2 text-[11px] leading-relaxed">{content.text.slice(0, 450)}</pre>}
    {type === "notebook" && content.text && <span className="break-words text-sm">{node.title} (.ipynb)</span>}
    {files.length > 0 && <div className="grid gap-1">
      {files.map((file) => <div key={file.id} className="relative flex items-center gap-2 py-0.5 text-xs text-muted-foreground">
        <span className="min-w-0 flex-1 truncate">{file.name}</span>
        <Button asChild size="icon-xs" variant="ghost" className="nodrag nopan"><a href={fileUrl(file.id, true)} aria-label={`Download ${file.name}`}><ArrowDownToLine /></a></Button>
      </div>)}
    </div>}
    {!files.length && fileKinds[type] && <div className="nodrag nopan">
      <Input ref={picker} className="hidden" type="file" accept={fileKinds[type]} onChange={e => {
        const picked = e.currentTarget.files?.[0]
        e.currentTarget.value = ""
        if (!picked) return
        setUploading(true)
        void upload(node.id, picked).finally(() => setUploading(false))
      }} />
      <Button size="sm" variant="ghost" disabled={uploading} className="text-muted-foreground" onClick={() => picker.current?.click()}>
        <Plus />{uploading ? "Uploading..." : `Add ${nodeTypes[type].label.toLowerCase()}`}
      </Button>
    </div>}
    {["markdown", "code", "notebook"].includes(type) && !files.length && !content.text && <p className="text-xs text-muted-foreground">Double-click to edit</p>}
  </div>
}

const MoodNode = memo(function MoodNode({ data, selected }: NodeProps<FlowNode>) {
  const actions = useContext(Actions)!
  const kind = nodeTypes[data.type]
  const Icon = icons[data.content.icon ?? "Box"] ?? kind.icon
  const file = data.files[0]
  const photo = data.type === "gallery" && file
  const color = data.type === "palette" ? data.content.colors?.[0]?.value ?? "#a1a1aa" : undefined
  const label = data.type === "text"
  const bare = Boolean(label || photo || color)
  const picker = useRef<HTMLInputElement>(null)
  const refresh = useUpdateNodeInternals()
  const todo = data.type === "todo"
  const portStyle = todo ? { top: "1.4375rem" } : undefined
  useEffect(() => {
    const input = picker.current
    if (!input || !color) return
    // Native change commits the choice once, after the live input previews.
    const commit = () => {
      if (input.value !== color.toLowerCase()) actions.save(data, {
        ...data.content, colors: [{ id: data.content.colors?.[0]?.id ?? "color-0", value: input.value }],
      })
    }
    input.addEventListener("change", commit)
    return () => input.removeEventListener("change", commit)
  }, [actions, color, data])
  return <>
    <NodeResizer isVisible={selected} minWidth={bare ? 40 : 150} minHeight={bare ? 24 : 54}
      maxWidth={16384} maxHeight={16384} keepAspectRatio={Boolean(photo)} color="#38bdf8"
      onResizeEnd={(_, rect) => actions.resize(data.id, rect)} />
    <Handle id="node" title="Connect to node" style={portStyle} type="target" position={Position.Left} className="mood-handle" />
    <ContextMenu>
      <ContextMenuTrigger asChild onContextMenu={(event) => event.stopPropagation()}>
        <div className={bare ? "node-body size-full" : "node-body nowheel size-full overflow-auto rounded-xl border bg-card p-3 shadow-md"}
          onScroll={todo ? () => refresh(data.id) : undefined}
          style={color ? { backgroundColor: color } : undefined}>
          {label ? <div className="canvas-label nowheel size-full overflow-auto whitespace-pre-wrap" style={textStyle(data.content)}>
            {data.content.text || "Double-click to write"}
          </div> : photo ? <img src={fileUrl(photo.id) + "?preview=1"} alt={photo.name} draggable={false}
            loading="lazy" decoding="async" className="pointer-events-none block size-full object-contain select-none"
            onError={({ currentTarget }) => {
              if (currentTarget.src.endsWith("?preview=1")) currentTarget.src = fileUrl(photo.id)
            }} /> : color ? <Input ref={picker} key={color} type="color" aria-label="Pick node color"
              tabIndex={-1} className="pointer-events-none absolute inset-0 size-full opacity-0" defaultValue={color}
              onClick={event => event.stopPropagation()}
              onInput={event => { event.currentTarget.parentElement!.style.backgroundColor = event.currentTarget.value }} /> : data.type === "custom"
            ? <div className="flex h-full items-center gap-2 text-sm font-medium"><Icon className="size-5 shrink-0" /><span className="break-all">{data.title}</span></div>
            : <NodePreview node={data} />}
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent className="w-60">
        <ContextMenuLabel className="break-words">{data.title}</ContextMenuLabel>
        <div className="grid gap-1 px-2 pb-2 text-xs text-muted-foreground">
          <span>{kind.label}{color && " / " + color.toUpperCase()}</span>
          {file && <span className="break-all">{file.name} ({Math.ceil(file.size / 1024)} KB)</span>}
          {!!data.content.tags?.length && <span className="break-all">{data.content.tags.map(tag => "#" + tag).join(" ")}</span>}
        </div>
        <ContextMenuSeparator />
        {file && <ContextMenuItem asChild><a href={fileUrl(file.id, true)}><ArrowDownToLine /> Download original</a></ContextMenuItem>}
        <ContextMenuItem onSelect={() => actions.edit(data)}><Pencil /> Edit node</ContextMenuItem>
        <ContextMenuItem onSelect={() => actions.edit(data, true)}><Type /> Rename</ContextMenuItem>
        <ContextMenuItem onSelect={() => actions.link(data.id)}><Link2 /> Connect to node</ContextMenuItem>
        <ContextMenuSub>
          <ContextMenuSubTrigger><Plus /> Add connected node</ContextMenuSubTrigger>
          <ContextMenuSubContent>
            {kinds.map(([type, kind]) => <ContextMenuItem key={type} onSelect={() => actions.add(type, undefined, data.id)}><kind.icon />{kind.label}</ContextMenuItem>)}
          </ContextMenuSubContent>
        </ContextMenuSub>
        <ContextMenuSeparator />
        <ContextMenuItem variant="destructive" onSelect={() => actions.remove(data)}><Trash2 /> Delete node</ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
    <Handle id="node" title="Connect whole node" style={portStyle} type="source" position={Position.Right} className="mood-handle" />
  </>
}, (prev, next) => prev.data === next.data && prev.selected === next.selected)

const flowTypes = { board: MoodNode }

function freePosition(anchor: XYPosition, nodes: FlowNode[]) {
  const width = 256
  const height = 180
  const gap = 26
  const fits = (point: XYPosition) => !nodes.some(({ position, measured }) =>
    point.x < position.x + (measured?.width ?? width) + gap && point.x + width + gap > position.x
    && point.y < position.y + (measured?.height ?? height) + gap && point.y + height + gap > position.y)
  if (fits(anchor)) return anchor
  for (let ring = 1; ; ring++) {
    for (const [x, y] of [[ring, 0], [-ring, 0], [0, ring], [0, -ring]]) {
      const point = { x: anchor.x + x * (width + gap), y: anchor.y + y * (height + gap) }
      if (fits(point)) return point
    }
    for (let x = -ring; x <= ring; x++) {
      for (let y = -ring; y <= ring; y++) {
        if (Math.max(Math.abs(x), Math.abs(y)) !== ring || !x || !y) continue
        const point = { x: anchor.x + x * (width + gap), y: anchor.y + y * (height + gap) }
        if (fits(point)) return point
      }
    }
  }
}

function AddNodeMenu({ add }: { add: NodeActions["add"] }) {
  return <DropdownMenu>
    <DropdownMenuTrigger asChild><Button aria-label="Add node" className="gap-2 max-sm:size-9 max-sm:p-0"><Plus /><span className="hidden sm:inline">Add node</span><ChevronDown className="hidden size-3 opacity-60 sm:block" /></Button></DropdownMenuTrigger>
    <DropdownMenuContent align="end" className="w-48">
      {kinds.map(([type, kind]) => <DropdownMenuItem key={type} onSelect={() => add(type)}><kind.icon /> {kind.label}</DropdownMenuItem>)}
    </DropdownMenuContent>
  </DropdownMenu>
}

function readViewport(id: string): Viewport | undefined {
  try {
    const entry = JSON.parse(localStorage.getItem(`moodboard:viewport:${id}`) ?? "null")
    if (entry && [entry.x, entry.y, entry.zoom].every(Number.isFinite) && entry.zoom >= 0.1 && entry.zoom <= 3) return entry
  } catch { /* use canvas defaults */ }
}

function AlignmentLines({ vertical, horizontal }: Guides) {
  const { x, y, zoom } = useViewport()
  if (!vertical && !horizontal) return null
  return <svg aria-hidden="true" className="pointer-events-none absolute inset-0 z-10 size-full text-fuchsia-400" stroke="currentColor" strokeDasharray="5 3">
    {vertical && <line x1={x + vertical.at * zoom} x2={x + vertical.at * zoom} y1={y + vertical.start * zoom - 10} y2={y + vertical.end * zoom + 10} />}
    {horizontal && <line x1={x + horizontal.start * zoom - 10} x2={x + horizontal.end * zoom + 10} y1={y + horizontal.at * zoom} y2={y + horizontal.at * zoom} />}
  </svg>
}

function ZoomTools() {
  const flow = useReactFlow()
  const { zoom } = useViewport()
  return <Card className="absolute right-4 bottom-4 z-10 flex flex-row items-center gap-1 rounded-xl p-1 shadow-lg shadow-black/20">
    <Button variant="ghost" size="icon-sm" aria-label="Zoom out" onClick={() => void flow.zoomOut({ duration: 180 })}><Minus /></Button>
    <span className="w-11 text-center text-xs text-muted-foreground tabular-nums">{Math.round(zoom * 100)}%</span>
    <Button variant="ghost" size="icon-sm" aria-label="Zoom in" onClick={() => void flow.zoomIn({ duration: 180 })}><Plus /></Button>
    <span className="mx-0.5 h-4 border-l" />
    <Button variant="ghost" size="icon-sm" aria-label="Fit all nodes" onClick={() => void flow.fitView({ duration: 240, maxZoom: 1, padding: 0.2 })}><Crosshair /></Button>
  </Card>
}

function SpaceCanvas({ space }: { space: Space }) {
  const [nodes, setNodes, onNodesChange] = useNodesState<FlowNode>([])
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [retry, setRetry] = useState(0)
  const [saving, setSaving] = useState(0)
  const [error, setError] = useState("")
  const [editor, setEditor] = useState<{ id: string; rename: boolean } | null>(null)
  const [deleting, setDeleting] = useState<BoardNode | null>(null)
  const [connecting, setConnecting] = useState("")
  const [contextEdge, setContextEdge] = useState("")
  const contextPoint = useRef<XYPosition | undefined>(undefined)
  const moveQueue = useRef(new Map<string, Geometry>())
  const movingNow = useRef(false)
  const [guides, setGuides] = useState<Guides>({})
  const [query, setQuery] = useState("")
  const terms = useMemo(() => query.toLowerCase().split(/[,\s]+/).filter(Boolean), [query])
  const hits = useMemo(() => new Set(terms.length
    ? nodes.filter((node) => matches(node.data, terms)).map((node) => node.id) : []), [nodes, terms])
  const selection = JSON.stringify(nodes.filter(node => node.selected).map(node => node.id))
  const trace = useMemo(() => {
    const selected = new Set<string>(JSON.parse(selection))
    const neighbors = new Set<string>()
    if (!selected.size) return { edges, neighbors }
    const highlighted = edges.map(edge => {
      const active = selected.has(edge.source) || selected.has(edge.target)
      if (active) {
        if (!selected.has(edge.source)) neighbors.add(edge.source)
        if (!selected.has(edge.target)) neighbors.add(edge.target)
      }
      return active ? { ...edge, style: { stroke: "#38bdf8", strokeWidth: 2.4 },
        markerEnd: { type: MarkerType.ArrowClosed, color: "#38bdf8" } } : edge
    })
    return { edges: highlighted, neighbors }
  }, [edges, selection])
  const visibleNodes = useMemo(() => hits.size || trace.neighbors.size ? nodes.map(node => {
    const className = hits.has(node.id) ? "search-match" : trace.neighbors.has(node.id) ? "neighbor" : ""
    return className ? { ...node, className } : node
  }) : nodes, [hits, nodes, trace])
  const bounds = useRef<HTMLDivElement>(null)
  const flow = useReactFlow<FlowNode>()
  const [viewport] = useState(() => readViewport(space.id))

  useEffect(() => {
    let active = true
    api<Board>(`/spaces/${space.id}/board`).then((board) => {
      if (!active) return
      setNodes(board.nodes.map(flowNode))
      setEdges(board.edges.map(flowEdge))
    }).catch((failure) => {
      if (active) { setLoadError(true); setError(errorText(failure)) }
    }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [space.id, retry, setNodes, setEdges])

  const write = useCallback(async <T,>(action: () => Promise<T>) => {
    setSaving((count) => count + 1)
    setError("")
    try { return await action() } catch (failure) { setError(errorText(failure)) } finally {
      setSaving((count) => count - 1)
    }
  }, [])

  const edits = useRef(new Map<string, Promise<void>>())
  const update = useCallback((id: string, patch: Partial<BoardNode>) => {
    setNodes((current) => current.map((node) => node.id === id
      ? { ...node, ariaLabel: patch.title ?? node.ariaLabel, data: { ...node.data, ...patch } } : node))
    if (patch.content?.items) {
      const ids = new Set(["node", ...patch.content.items.map(item => item.id)])
      setEdges(current => current.filter(edge =>
        (edge.source !== id || ids.has(edge.sourceHandle ?? "node")) &&
        (edge.target !== id || ids.has(edge.targetHandle ?? "node"))))
    }
  }, [setNodes, setEdges])

  const connect = useCallback(async (source: string, target: string, sourceHandle?: string | null, targetHandle?: string | null) => {
    if (!source || !target || source === target) return
    await Promise.all([edits.current.get(source), edits.current.get(target)])
    const edge = await write(() => api<BoardEdge>(`/spaces/${space.id}/edges`, "POST", { source, target, sourceHandle: sourceHandle ?? "node", targetHandle: targetHandle ?? "node" }))
    if (edge) setEdges((current) => current.some((existing) => existing.id === edge.id) ? current : [...current, flowEdge(edge)])
  }, [setEdges, space.id, write])

  const positionFor = useCallback((source?: string) => {
    const sourceNode = source ? flow.getNode(source) : undefined
    if (sourceNode) return { x: sourceNode.position.x + 330, y: sourceNode.position.y }
    const rect = bounds.current?.getBoundingClientRect()
    if (!rect) return { x: 0, y: 0 }
    const center = flow.screenToFlowPosition({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 })
    return { x: center.x - 128, y: center.y - 50 }
  }, [flow])

  const add = useCallback(async (kind: NodeKind, position?: XYPosition, source?: string) => {
    const at = position ?? freePosition(positionFor(source), flow.getNodes())
    const item = await write(() => api<BoardNode>(`/spaces/${space.id}/nodes`, "POST", { title: kind === "custom" ? "Untitled" : nodeTypes[kind].label, type: kind, ...at }))
    if (item) {
      setNodes((current) => [...current, flowNode(item)])
      if (!["apps", "pairs", "todo", "list"].includes(kind)) setEditor({ id: item.id, rename: false })
      if (source) void connect(source, item.id)
    }
  }, [flow, positionFor, write, space.id, setNodes, connect])

  const persistGeometry = useCallback(async (changes: [string, Geometry][]) => {
    for (const [id, rect] of changes) moveQueue.current.set(id, { ...moveQueue.current.get(id), ...rect })
    if (movingNow.current) return
    movingNow.current = true
    try {
      while (moveQueue.current.size) {
        const batch = moveQueue.current
        moveQueue.current = new Map()
        const positions = Array.from(batch, ([id, rect]) => ({ id, ...rect }))
        const saved = await write(() => api<{ changed: number }>(`/spaces/${space.id}/positions`, "PATCH", { positions }))
        if (saved && saved.changed !== batch.size) setError("Some nodes no longer exist. Reload this space.")
        setNodes((current) => current.map((entry) => {
          const pos = batch.get(entry.id)
          if (!pos) return entry
          if (saved) return { ...entry, data: { ...entry.data, ...pos } }
          if (entry.dragging || entry.position.x !== pos.x || entry.position.y !== pos.y) return entry
          return { ...entry, position: { x: entry.data.x, y: entry.data.y }, width: entry.data.width ?? (entry.data.type === "text" ? undefined : 256), height: entry.data.height ?? (entry.data.type === "palette" ? 128 : undefined) }
        }))
      }
    } finally {
      movingNow.current = false
    }
  }, [setNodes, space.id, write])

  function dragGuides(moving: FlowNode[], free: boolean, dropped = false) {
    const lines = free ? {} : alignment(nodes, moving, flow.getZoom())
    if (!dropped) {
      setGuides(lines)
      return
    }
    setGuides({})
    const dx = lines.vertical?.shift ?? 0
    const dy = lines.horizontal?.shift ?? 0
    const positions = new Map(moving.map(node => [node.id, { x: node.position.x + dx, y: node.position.y + dy }]))
    if (dx || dy) setNodes(current => current.map(node => {
      const position = positions.get(node.id)
      return position ? { ...node, position } : node
    }))
    void persistGeometry([...positions])
  }

  function selectMatches() {
    if (!hits.size) return
    setNodes((current) => current.map((node) => ({ ...node, selected: hits.has(node.id) })))
    void flow.fitView({ nodes: Array.from(hits, (id) => ({ id })), duration: 240, maxZoom: 1, padding: 0.25 })
  }

  const actions = useMemo<NodeActions>(() => ({
    edit: async (node, rename = false) => { await edits.current.get(node.id); setEditor({ id: node.id, rename }) },
    remove: setDeleting,
    link: setConnecting,
    add: (kind, position, source) => void add(kind, position, source),
    resize: (id, { x, y, width, height }) => void persistGeometry([[id, { x, y, width, height }]]),
    upload: async (id, file) => {
      const uploaded = await write(() => api<BoardNode["files"][number]>(`/nodes/${id}/files`, "POST", file))
      if (uploaded) update(id, { files: [uploaded] })
    },
    save: (node, content) => {
      const id = node.id
      const previous = edits.current.get(id)
      setNodes(current => current.map(n => n.id === id ? { ...n, data: { ...n.data, content } } : n))
      const task = Promise.resolve(previous).then(async () => {
        if (edits.current.get(id) !== task) return
        const result = await write(() => api<BoardNode>(`/nodes/${id}`, "PATCH", { content }))
        if (edits.current.get(id) !== task) return
        edits.current.delete(id)
        if (result) update(id, { content: result.content })
        else {
          const board = await write(() => api<Board>(`/spaces/${space.id}/board`))
          const original = board?.nodes.find(n => n.id === id)
          if (!edits.current.has(id)) update(id, { content: original?.content ?? node.content })
          setError("Could not save this edit. Check your connection and try again.")
        }
      })
      edits.current.set(id, task)
    },
  }), [add, update, write, setNodes, space.id, persistGeometry])
  const edited = editor && nodes.find((node) => node.id === editor.id)?.data

  return <Actions.Provider value={actions}>
    <div ref={bounds} className="relative min-h-0 flex-1 overflow-hidden bg-background" onKeyDown={(event) => { if (event.key === "Escape") setConnecting("") }}>
      <div className="canvas-toolbar pointer-events-none absolute inset-x-0 top-0 z-10 flex items-start justify-between gap-3 p-4 sm:p-6">
        <div className="pointer-events-auto flex min-w-0 items-center gap-2">
          <div className="relative w-72 min-w-0">
            <Search className="absolute left-3 top-2.5 size-4 text-muted-foreground" />
            <Input aria-label="Search nodes" className="bg-background pl-9 pr-9 shadow-sm dark:bg-card" placeholder="Search nodes, files, #tags" value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") setQuery("")
                if (event.key === "Enter" && !event.nativeEvent.isComposing) { selectMatches(); event.currentTarget.blur() }
              }} />
            {query && <Button size="icon-xs" variant="ghost" className="absolute right-2 top-1.5" aria-label="Clear search" onClick={() => setQuery("")}><X /></Button>}
            {!!terms.length && <div className="absolute top-full mt-1.5 flex flex-wrap items-center gap-2 rounded-lg border bg-card px-2 py-1 text-xs shadow">
              <span role="status">{hits.size} {hits.size === 1 ? "match" : "matches"}</span>
              {!!hits.size && <Button size="sm" variant="secondary" onClick={selectMatches}>Select matches</Button>}
            </div>}
          </div>
          <Badge variant="outline" className="hidden bg-background/90 font-normal lg:inline-flex">{nodes.length} {nodes.length === 1 ? "node" : "nodes"}</Badge>
          <Badge variant="outline" className="hidden bg-background/90 font-normal xl:inline-flex">{edges.length} {edges.length === 1 ? "connection" : "connections"}</Badge>
        </div>
        {!loading && !loadError && <div className="pointer-events-auto"><AddNodeMenu add={actions.add} /></div>}
      </div>
      <ContextMenu>
        <ContextMenuTrigger className="block size-full" onContextMenu={(event) => {
          setContextEdge((event.target as Element).closest(".react-flow__edge")?.getAttribute("data-id") ?? "")
          contextPoint.current = flow.screenToFlowPosition({ x: event.clientX, y: event.clientY })
        }}>
          <ReactFlow multiSelectionKeyCode={["Control", "Meta"]} selectionKeyCode="Shift" nodes={visibleNodes} edges={trace.edges} nodeTypes={flowTypes} onNodesChange={onNodesChange} onEdgesChange={onEdgesChange}
            defaultViewport={viewport} className="dark" minZoom={0.1} maxZoom={3}
            panOnScroll panOnDrag={[0, 1]} zoomOnScroll={false} zoomOnDoubleClick={false}
            onlyRenderVisibleElements edgesReconnectable={false} deleteKeyCode={null}
            onNodeClick={(event, node) => {
              if (connecting) {
                if (connecting !== node.id) { void connect(connecting, node.id); setConnecting("") }
                return
              }
              if (node.data.type !== "palette" || event.ctrlKey || event.metaKey || event.shiftKey || event.detail > 1) return
              const target = event.target as Element
              if (target.closest(".react-flow__handle, .react-flow__resize-control, input")) return
              const input = target.closest(".react-flow__node")?.querySelector<HTMLInputElement>('input[type="color"]')
              if (input?.showPicker) input.showPicker()
              else input?.click()
            }}
            onNodeDoubleClick={(event, node) => { if (node.data.type !== "palette" && !connecting && !(event.target as Element).closest(".nodrag,button,input,a")) actions.edit(node.data) }}
            onNodeDrag={(event, node, dragged) => dragGuides(dragged.length ? dragged : [node], event.altKey)}
            onSelectionDrag={(event, dragged) => dragGuides(dragged, event.altKey)}
            onNodeDragStop={(event, node, dragged) => dragGuides(dragged.length ? dragged : [node], event.altKey, true)}
            onSelectionDragStop={(event, dragged) => dragGuides(dragged, event.altKey, true)}
            onConnect={({ source, target, sourceHandle, targetHandle }: Connection) => void connect(source, target, sourceHandle, targetHandle)}
            isValidConnection={({ source, target }) => source !== target}
            onMoveEnd={(_, next) => localStorage.setItem(`moodboard:viewport:${space.id}`, JSON.stringify(next))}
            proOptions={{ hideAttribution: true }}>
            <Background variant={BackgroundVariant.Dots} gap={22} size={1.35} color="var(--color-zinc-800)" />
          </ReactFlow>
        </ContextMenuTrigger>
        <ContextMenuContent className="w-48">
          {contextEdge ? <ContextMenuItem variant="destructive" onSelect={() => {
            const id = contextEdge
            void write(async () => {
              await api(`/spaces/${space.id}/edges/${id}`, "DELETE")
              setEdges((current) => current.filter((edge) => edge.id !== id))
            })
          }}><Unlink2 /> Delete connection</ContextMenuItem> : <>
            <ContextMenuSub>
              <ContextMenuSubTrigger disabled={loading || loadError}><Plus /> Add node</ContextMenuSubTrigger>
              <ContextMenuSubContent>
                {kinds.map(([type, kind]) => <ContextMenuItem key={type} onSelect={() => actions.add(type, contextPoint.current)}><kind.icon /> {kind.label}</ContextMenuItem>)}
              </ContextMenuSubContent>
            </ContextMenuSub>
            <ContextMenuItem onSelect={() => void flow.fitView({ duration: 240, maxZoom: 1 })}><Crosshair /> Fit all nodes</ContextMenuItem>
          </>}
        </ContextMenuContent>
      </ContextMenu>
      {connecting && <Card className="absolute top-16 left-1/2 z-20 flex -translate-x-1/2 flex-row items-center gap-2 px-3 py-1.5 text-xs shadow-lg">
        <Link2 className="size-4 text-primary" /><span className="whitespace-nowrap">Select a node to connect.</span>
        <Button size="icon-sm" variant="ghost" aria-label="Cancel connection" onClick={() => setConnecting("")}><X /></Button>
      </Card>}
      {(loading || loadError || !nodes.length) && <div className="pointer-events-none absolute inset-0 grid place-items-center p-5 text-center">
        <Card className="pointer-events-auto grid max-w-xs justify-items-center gap-3 rounded-2xl border px-6 py-7 shadow-2xl shadow-black/30">
          <span className="grid size-12 place-items-center rounded-xl bg-primary/10 text-primary"><Box className="size-6" /></span>
          <h2 className="text-lg font-semibold">{loading ? "Loading canvas…" : loadError ? "Canvas unavailable" : "An open canvas"}</h2>
          {loadError ? <Button variant="outline" onClick={() => { setLoadError(false); setLoading(true); setRetry((count) => count + 1) }}>Try again</Button>
            : !loading && <><p className="text-sm text-muted-foreground">Place your first node anywhere on the board.</p><AddNodeMenu add={actions.add} /></>}
        </Card>
      </div>}
      <div className="pointer-events-none absolute bottom-5 left-5 z-10 hidden items-center gap-2 rounded-lg border bg-background/90 px-2.5 py-1.5 text-[11px] text-muted-foreground sm:flex">
        {saving > 0 ? "Saving…" : <><span>Ctrl/Cmd + click to select multiple</span><span aria-hidden="true">·</span><span>Right-click for actions</span><ArrowRight className="size-3" /></>}
      </div>
      {error && <Card role="alert" className="absolute bottom-20 left-4 z-20 flex max-w-[calc(100%-2rem)] flex-row items-center gap-2 border-destructive/40 p-2 pl-3 text-xs text-destructive">
        {error}<Button size="icon-sm" variant="ghost" aria-label="Dismiss error" onClick={() => setError("")}><X /></Button>
      </Card>}
      <AlignmentLines {...guides} />
      <ZoomTools />
    </div>
    {edited && editor && <Suspense fallback={null}>
      <NodeEditor key={`${editor.id}:${editor.rename}`} node={edited} rename={editor.rename} close={() => setEditor(null)} update={(patch) => update(edited.id, patch)} />
    </Suspense>}
    <AlertDialog open={Boolean(deleting)} onOpenChange={(open) => { if (!open) setDeleting(null) }}>
      <AlertDialogContent>
        <AlertDialogHeader><AlertDialogTitle>Delete {deleting?.title}?</AlertDialogTitle>
          <AlertDialogDescription>This removes the node, its attachments, and all its connections.</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={() => {
            const node = deleting
            if (!node) return
            void write(async () => {
              await api(`/nodes/${node.id}`, "DELETE")
              setNodes((current) => current.filter((entry) => entry.id !== node.id))
              setEdges((current) => current.filter((edge) => edge.source !== node.id && edge.target !== node.id))
              if (connecting === node.id) setConnecting("")
            })
          }}>Delete node</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </Actions.Provider>
}

export default function Canvas({ space }: { space: Space }) {
  return <ReactFlowProvider><SpaceCanvas space={space} /></ReactFlowProvider>
}
