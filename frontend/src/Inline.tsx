import { Handle, Position, useUpdateNodeInternals } from "@xyflow/react"
import { useEffect, useState } from "react"
import { Check, ExternalLink, Pencil, Plus, Trash2, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { icons } from "./board"
import type { BoardNode, Content, Project } from "./board"

export function IconPicker({ value = "Box", change }: {
  value: keyof typeof icons | undefined; change: (value: keyof typeof icons) => void
}) {
  return <div className="flex flex-wrap gap-1">
    {(Object.keys(icons) as (keyof typeof icons)[]).map(name => {
      const Icon = icons[name]
      return <Button type="button" key={name} size="icon-sm" title={name} aria-label={name} aria-pressed={value === name}
        variant={value === name ? "default" : "outline"} onClick={() => change(name)}><Icon /></Button>
    })}
  </div>
}

const statuses = ["Live", "Building", "Paused", "Failed", "Offline", "Planned"]

export function ProjectFields({ app, change, remove }: {
  app: Project; change: (next: Project) => void; remove?: () => void
}) {
  return <div className="grid min-w-0 gap-2 rounded-md border p-2">
    <Input required placeholder="Project name" aria-label="Project name" maxLength={120} value={app.name} onChange={e => change({ ...app, name: e.target.value })} />
    <Input placeholder="Platform (e.g. Vercel)" aria-label="Platform" maxLength={120} value={app.platform} onChange={e => change({ ...app, platform: e.target.value })} />
    <Input type="url" pattern="https?://.+" placeholder="https://..." aria-label="Project URL" maxLength={2048} value={app.url} onChange={e => change({ ...app, url: e.target.value })} />
    <div className="flex justify-between gap-1">
      <Select value={app.status} onValueChange={status => change({ ...app, status })}>
        <SelectTrigger aria-label="Project status"><SelectValue /></SelectTrigger>
        <SelectContent>{statuses.map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent>
      </Select>
      {remove && <Button type="button" size="icon-sm" variant="ghost" aria-label="Remove project" onClick={remove}><Trash2 /></Button>}
    </div>
  </div>
}

type Save = (content: Content) => void
type Draft = { id: string; text: string; key: string; value: string; app: Project }
export function InlineRows({ node, save }: { node: BoardNode; save: Save }) {
  const { type, content } = node
  const [draft, setDraft] = useState<Draft | null>(null)
  const refresh = useUpdateNodeInternals()
  useEffect(() => {
    if (type === "todo") refresh(node.id)
  }, [refresh, type, node.id, content.items, draft?.id])
  const items = content.items ?? []
  const pairs = content.pairs ?? []
  const apps = content.apps ?? []
  const groups = [...new Set([...items.map(item => item.category)])]
  const label = type === "apps" ? "project" : type === "pairs" ? "pair" : type === "todo" ? "task" : "item"
  function edit(id = "") {
    const pair = pairs.find(row => row.id === id)
    setDraft({ id, text: items.find(row => row.id === id)?.text ?? "", key: pair?.key ?? "", value: pair?.value ?? "",
      app: apps.find(row => row.id === id) ?? { id: crypto.randomUUID(), name: "", platform: "", status: "Live", url: "" } })
  }
  function commit(row: Draft) {
    const id = row.id || crypto.randomUUID()
    if (type === "apps") {
      save({ ...content, apps: row.id ? apps.map(a => a.id === id ? row.app : a) : [...apps, row.app] })
    } else if (type === "pairs") {
      const pair = { id, key: row.key.trim(), value: row.value }
      save({ ...content, pairs: row.id ? pairs.map(p => p.id === id ? pair : p) : [...pairs, pair] })
    } else {
      const text = row.text.trim()
      save({ ...content, items: row.id ? items.map(item => item.id === id ? { ...item, text } : item)
        : [...items, { id, text, done: false, category: "" }] })
    }
    setDraft(null)
  }
  const pencil = (id: string, name: string) => <Button className="nodrag nopan opacity-60 hover:opacity-100" variant="ghost" size="icon-xs"
    aria-label={`Edit ${name}`} onClick={() => edit(id)}><Pencil /></Button>
  return <div className="grid min-w-0 gap-1">
    {apps.map(app => <div key={app.id} className="relative flex items-center gap-1">
      
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium" title={app.name}>{app.name}</p>
        <p className="truncate text-xs text-muted-foreground">{app.platform}</p>
        <Select value={app.status} onValueChange={status => save({ ...content, apps: [{ ...app, status }] })}>
          <SelectTrigger size="sm" className="nodrag nopan mt-2 text-xs" aria-label="Track project status">
            <span className={`size-2 rounded-full ${app.status === "Live" ? "bg-emerald-400" : app.status === "Failed" ? "bg-red-400" : "bg-zinc-400"}`} />
            <SelectValue />
          </SelectTrigger>
          <SelectContent>{statuses.map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent>
        </Select>
      </div>
      {app.url && <Button className="nodrag nopan" asChild variant="ghost" size="icon-xs"><a href={app.url} target="_blank" rel="noopener noreferrer" aria-label={`Open ${app.name}`}><ExternalLink /></a></Button>}
      {pencil(app.id, app.name)}
    </div>)}
    {pairs.map(pair => <div key={pair.id} className="relative grid grid-cols-[2fr_3fr_auto] items-center gap-2 py-1 text-xs">
      <span className="break-all text-muted-foreground">{pair.key}</span>
      <span className="whitespace-pre-wrap break-all">{pair.value}</span>{pencil(pair.id, pair.key)}
    </div>)}
    {groups.map(group => <div key={group} className={type === "todo" ? "grid min-w-0 gap-1.5" : "grid gap-0.5"}>
      {group && <p className="text-[10px] text-muted-foreground uppercase">{group}</p>}
      {items.filter(item => item.category === group).map(item => <div key={item.id} className={`relative flex min-w-0 items-center gap-2 text-xs ${type === "todo" ? "task-row rounded-lg border bg-muted/50 px-2.5 py-1" : "py-0.5"}`}>
        {type === "todo" && <>
          <Handle type="target" id={item.id} position={Position.Left} className="mood-handle task-port" title={`Connect to ${item.text}`} />
          <Handle type="source" id={item.id} position={Position.Right} className="mood-handle task-port" title={`Connect ${item.text} to another node or task`} />
        </>}
        {type === "todo" ? <Checkbox className="nodrag nopan" aria-label={`Complete ${item.text}`} checked={item.done}
          onCheckedChange={() => save({ ...content, items: items.map(row => row.id === item.id ? { ...row, done: !row.done } : row) })} />
          : <span className="size-1 rounded-full bg-muted-foreground" />}
        <span className={`min-w-0 flex-1 truncate ${item.done ? "text-muted-foreground line-through" : ""}`} title={item.text}>{item.text}</span>
        {pencil(item.id, item.text)}
      </div>)}
    </div>)}
    {draft ? <form className="nodrag nopan grid gap-1" onSubmit={e => { e.preventDefault(); commit(draft) }}>
      {type === "apps" ? <ProjectFields app={draft.app} change={app => setDraft({ ...draft, app })} />
        : type === "pairs" ? <>
          <Input required autoFocus placeholder="Key" maxLength={120} value={draft.key} onChange={e => setDraft({ ...draft, key: e.target.value })} />
          <Input placeholder="Value" value={draft.value} onChange={e => setDraft({ ...draft, value: e.target.value })} />
        </> : <Input required autoFocus placeholder={`Enter ${label}`} value={draft.text} onChange={e => setDraft({ ...draft, text: e.target.value })} />}
      <div className="flex justify-end gap-1">
        <Button type="button" size="icon-sm" variant="ghost" aria-label="Cancel" onClick={() => setDraft(null)}><X /></Button>
        <Button size="sm" disabled={!(type === "apps" ? draft.app.name : type === "pairs" ? draft.key : draft.text).trim()}><Check /> Save</Button>
      </div>
    </form> : (type === "todo" || !items.length) && !pairs.length && !apps.length && <Button className="nodrag nopan mt-1 justify-start text-muted-foreground" variant="ghost" size="sm" onClick={() => edit()}><Plus /> Add {label}</Button>}
  </div>
}
