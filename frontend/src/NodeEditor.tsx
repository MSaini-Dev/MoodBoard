import { lazy, Suspense, useState } from "react"
import type { FormEvent } from "react"
import { Download, File, Plus, Trash2, Upload, X } from "lucide-react"
import ReactMarkdown from "react-markdown"
import remarkGfm from "remark-gfm"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { api, errorText, fileUrl, fileKinds, nodeTypes, textStyle } from "./board"
import type { Attachment, BoardNode, Content, Item, Swatch } from "./board"
import { IconPicker, ProjectFields } from "./Inline"
import { Runner } from "./Runner"

const PdfPreview = lazy(() => import("./PdfPreview"))
const swatch = /^#[a-f\d]{6}$/i
type NotebookCell = {
  cell_type: string
  source: string | string[]
  [key: string]: unknown
}
type Notebook = { cells: NotebookCell[]; [key: string]: unknown }

function newCell(type: "code" | "markdown", source = ""): NotebookCell {
  return {
    id: crypto.randomUUID().slice(0, 8),
    cell_type: type,
    metadata: {},
    source,
    ...(type === "code" ? { execution_count: null, outputs: [] } : {}),
  }
}

function newNotebook(): Notebook {
  return { cells: [], metadata: {}, nbformat: 4, nbformat_minor: 5 }
}

const cellSource = (cell: NotebookCell) => Array.isArray(cell.source) ? cell.source.join("") : cell.source

function Markdown({ text }: { text: string }) {
  return <div className="markdown-preview text-sm"><ReactMarkdown remarkPlugins={[remarkGfm]} skipHtml>{text}</ReactMarkdown></div>
}

function parseNotebook(text: string): Notebook | null {
  try {
    const data = JSON.parse(text)
    if (!Array.isArray(data?.cells) || data.cells.some((cell) => !cell || typeof cell.cell_type !== "string"
      || (typeof cell.source !== "string" && !(Array.isArray(cell.source) && cell.source.every((line: unknown) => typeof line === "string"))))) return null
    return data
  } catch { return null }
}

function ChecklistEditor({ content, onChange, todo }: { content: Content; onChange: (content: Content) => void; todo: boolean }) {
  const [category, setCategory] = useState("")
  const [item, setItem] = useState("")
  const items = content.items ?? []
  const categories = content.categories ?? []
  const changeItem = (id: string, value: Partial<Item>) => onChange({ ...content, items: items.map((row) => row.id === id ? { ...row, ...value } : row) })
  function addItem() {
    if (!item.trim()) return
    onChange({ ...content, items: [...items, { id: crypto.randomUUID(), text: item.trim(), done: false, category: "" }] })
    setItem("")
  }
  function addCategory() {
    const name = category.trim()
    if (!name || categories.includes(name)) return
    onChange({ ...content, categories: [...categories, name] })
    setCategory("")
  }
  return <div className="grid gap-3">
    {todo && <div className="grid gap-2">
      <Label htmlFor="category">Subcategories</Label>
      <div className="flex gap-2">
        <Input id="category" placeholder="New subcategory" value={category} maxLength={120} onChange={(event) => setCategory(event.target.value)}
          onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); addCategory() } }} />
        <Button type="button" variant="outline" onClick={addCategory}><Plus /> Add</Button>
      </div>
      {categories.length > 0 && <div className="flex flex-wrap gap-2">
        {categories.map((name) => <Badge key={name} variant="secondary" className="gap-1">
          {name}<Button type="button" size="icon-xs" variant="ghost" aria-label={`Remove category ${name}`}
            onClick={() => onChange({ ...content, categories: categories.filter((value) => value !== name), items: items.map((row) => row.category === name ? { ...row, category: "" } : row) })}><X /></Button>
        </Badge>)}
      </div>}
    </div>}
    <Label htmlFor="new-item">{todo ? "Tasks" : "List item"}</Label>
    {items.map((row) => <div className="flex flex-wrap items-center gap-2 sm:flex-nowrap" key={row.id}>
      {todo && <Checkbox aria-label={`Complete ${row.text}`} checked={row.done} onCheckedChange={(done) => changeItem(row.id, { done: done === true })} />}
      <Input className="min-w-24 flex-1" aria-label="Item text" value={row.text} onChange={(event) => changeItem(row.id, { text: event.target.value })} />
      {todo && categories.length > 0 && <Select value={row.category ? `category:${row.category}` : "unassigned"} onValueChange={(value) => changeItem(row.id, { category: value === "unassigned" ? "" : value.slice(9) })}>
        <SelectTrigger aria-label="Task subcategory" className="max-w-40"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value="unassigned">Uncategorized</SelectItem>
          {categories.map((name) => <SelectItem key={name} value={`category:${name}`}>{name}</SelectItem>)}
        </SelectContent>
      </Select>}
      <Button type="button" size="icon-sm" variant="ghost" aria-label={`Remove ${row.text}`} onClick={() => onChange({ ...content, items: items.filter((entry) => entry.id !== row.id) })}><Trash2 /></Button>
    </div>)}
    {(todo || !items.length) && <div className="flex gap-2">
      <Input id="new-item" placeholder={todo ? "New task" : "New item"} value={item} onChange={(event) => setItem(event.target.value)}
        onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); addItem() } }} />
      <Button type="button" variant="outline" onClick={addItem}><Plus /> Add</Button>
    </div>}
  </div>
}

function PaletteEditor({ colors, onChange }: { colors: Swatch[]; onChange: (colors: Swatch[]) => void }) {
  return <div className="grid gap-2">
    <Label>Color</Label>
    <div className="flex flex-wrap gap-3">
      {colors.map(({ id, value }, index) => <Card key={id} className="w-32 gap-2 p-2">
        <Input type="color" aria-label={`Pick swatch ${index + 1}`} className="h-12 cursor-pointer p-0"
          value={swatch.test(value) ? value : "#000000"} onChange={(event) => onChange(colors.map((color, i) => i === index ? { id, value: event.target.value } : color))} />
        <div className="flex items-center gap-1">
          <Input aria-label={`Hex for swatch ${index + 1}`} className="min-w-0 font-mono text-xs" maxLength={7} value={value}
            onChange={(event) => onChange(colors.map((color, i) => i === index ? { id, value: event.target.value } : color))} />
          <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove swatch ${index + 1}`} onClick={() => onChange(colors.filter((_, i) => i !== index))}><X /></Button>
        </div>
      </Card>)}
    </div>
    {!colors.length && <Button type="button" variant="outline" className="w-fit" onClick={() => onChange([...colors, { id: crypto.randomUUID(), value: "#a1a1aa" }])}><Plus /> Set color</Button>}
  </div>
}

function Attachments({ files, upload, remove, busy, accept }: { accept?: string; files: Attachment[]; upload: (files: FileList) => void; remove: (id: string) => void; busy: boolean }) {
  const [preview, setPreview] = useState("")
  return <div className="grid gap-3">
    {!files.length && <><Label htmlFor="files" className="gap-2"><Upload className="size-4" /> Attach file</Label>
    <Input id="files" type="file" accept={accept} disabled={busy} onChange={(event) => {
      if (event.target.files?.length) upload(event.target.files)
      event.target.value = ""
    }} />
    </>}
    {files.map((file) => <Card key={file.id} className="gap-2 p-2">
      <div className="flex items-center gap-2">
        <File className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate" title={file.name}>{file.name}</span>
        {file.type === "application/pdf" && <Button type="button" variant="outline" size="sm" onClick={() => setPreview(preview === file.id ? "" : file.id)}>{preview === file.id ? "Hide" : "Preview"}</Button>}
        <Button asChild size="icon-sm" variant="ghost"><a href={fileUrl(file.id, true)} aria-label={`Download ${file.name}`}><Download /></a></Button>
        <Button type="button" size="icon-sm" variant="ghost" disabled={busy} aria-label={`Detach ${file.name}`} onClick={() => remove(file.id)}><Trash2 /></Button>
      </div>
      {file.type.startsWith("image/") && <img loading="lazy" src={fileUrl(file.id)} alt={file.name} className="max-h-72 w-full rounded-md object-contain" />}
      {file.type.startsWith("video/") && <video controls preload="metadata" className="max-h-72 w-full rounded-md" src={fileUrl(file.id)} />}
      {preview === file.id && <Suspense fallback={<p>Loading PDF viewer…</p>}><PdfPreview key={file.id} id={file.id} /></Suspense>}
    </Card>)}
  </div>
}

export default function NodeEditor({ node, rename, close, update }: {
  node: BoardNode; rename: boolean; close: () => void; update: (patch: Partial<BoardNode>) => void
}) {
  const [title, setTitle] = useState(node.title)
  const [content, setContent] = useState(node.content)
  const [tagInput, setTagInput] = useState("")
  const [pairs, setPairs] = useState(node.content.pairs ?? [{ id: crypto.randomUUID(), key: "", value: "" }])
  function mergedTags() {
    const tags = [...(content.tags ?? []), ...tagInput.split(/[#,\s]+/).filter(Boolean)]
    return [...new Map(tags.map((tag) => [tag.toLowerCase(), tag])).values()]
  }
  function addTags() {
    setContent({ ...content, tags: mergedTags() })
    setTagInput("")
  }
  const [files, setFiles] = useState(node.files)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const text = content.text ?? ""
  const notebook = node.type === "notebook" ? parseNotebook(text) : null
  const type = nodeTypes[node.type]
  function setCells(cells: NotebookCell[]) {
    setContent({ ...content, text: JSON.stringify({ ...(notebook ?? newNotebook()), cells }, null, 2) })
  }

  async function perform(action: () => Promise<void>) {
    setBusy(true)
    setError("")
    try { await action() } catch (failure) { setError(errorText(failure)) } finally { setBusy(false) }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    void perform(async () => {
      if (!rename && content.colors?.some((color) => !swatch.test(color.value))) throw new Error("Use six-digit hex colors, such as #A1A1AA.")
      if (!rename && node.type === "notebook" && text.trim() && !notebook) throw new Error("Enter a valid .ipynb file with a cells array.")
      const draft = { ...content, tags: mergedTags() }
      if (content.items) draft.items = content.items.filter((item) => item.text.trim())
      if (node.type === "pairs") {
        draft.pairs = pairs.filter((pair) => pair.key.trim() || pair.value)
        if (!rename && draft.pairs.some((pair) => !pair.key.trim())) throw new Error("Enter a key for each value.")
      }
      const patch = await api<Partial<BoardNode>>(`/nodes/${node.id}`, "PATCH", rename ? { title } : { title, content: draft })
      update({ title: patch.title, content: patch.content })
      close()
    })
  }

  function upload(fileList: FileList) {
    const selected = Array.from(fileList)
    void perform(async () => {
      let current = files
      const errors = []
      for (const file of selected) {
        try {
          const attachment = await api<Attachment>(`/nodes/${node.id}/files`, "POST", file)
          current = [...current, attachment]
          setFiles(current)
          update({ files: current })
        } catch (failure) {
          errors.push(`${file.name}: ${errorText(failure)}`)
        }
      }
      if (errors.length) throw new Error(errors.join("\n"))
    })
  }

  return <Dialog open onOpenChange={(open) => { if (!open && !busy) close() }}>
    <DialogContent className="max-h-[90dvh] sm:max-w-2xl" showCloseButton={!busy}>
      <DialogHeader>
        <DialogTitle>{rename ? "Rename node" : `Edit ${type.label.toLowerCase()}`}</DialogTitle>
        <DialogDescription className="sr-only">Change the content of this node.</DialogDescription>
      </DialogHeader>
      <form onSubmit={save} className="grid min-h-0 gap-4">
        <div className="grid max-h-[64dvh] gap-4 overflow-auto px-1 py-1">
          {node.type === "text" && !rename && <div className="grid gap-3">
            <Label htmlFor="label-text">Text</Label>
            <Textarea autoFocus required id="label-text" placeholder="Heading or label" className="min-h-28 bg-zinc-950 dark:bg-zinc-950"
              style={textStyle(content)} value={text} onChange={event => setContent({ ...content, text: event.target.value })} />
            <div className="flex flex-wrap items-center gap-2">
              <Select value={String(content.fontSize ?? 28)} onValueChange={size => setContent({ ...content, fontSize: Number(size) })}>
                <SelectTrigger aria-label="Font size"><SelectValue /></SelectTrigger>
                <SelectContent>{[12, 14, 16, 18, 20, 24, 28, 32, 36, 48, 64, 80, 96, 120].map(size =>
                  <SelectItem key={size} value={String(size)}>{size} px</SelectItem>)}</SelectContent>
              </Select>
              <Select value={content.textAlign ?? "center"} onValueChange={(textAlign: "left" | "center" | "right") => setContent({ ...content, textAlign })}>
                <SelectTrigger aria-label="Text alignment"><SelectValue /></SelectTrigger>
                <SelectContent>{(["left", "center", "right"] as const).map(side =>
                  <SelectItem key={side} value={side}>{side.charAt(0).toUpperCase() + side.slice(1)}</SelectItem>)}</SelectContent>
              </Select>
              <Button type="button" variant={(content.bold ?? true) ? "secondary" : "outline"} className="font-bold"
                aria-pressed={content.bold ?? true} onClick={() => setContent({ ...content, bold: !(content.bold ?? true) })}>Bold</Button>
              <Input type="color" aria-label="Text color" className="w-12 cursor-pointer p-1" value={content.textColor ?? "#fafafa"}
                onChange={event => setContent({ ...content, textColor: event.target.value })} />
            </div>
          </div>}
          <div className="grid gap-2"><Label htmlFor="node-title">Title</Label>
            <Input id="node-title" required maxLength={120} value={title} onChange={(event) => setTitle(event.target.value)} />
          </div>
          {!rename && <>
            {node.type === "custom" && <IconPicker value={content.icon} change={icon => setContent({ ...content, icon })} />}
            {node.type === "apps" && <>
              {content.apps?.map(app => <ProjectFields key={app.id} app={app}
                change={next => setContent({ ...content, apps: content.apps?.map(row => row.id === app.id ? next : row) })}
                remove={() => setContent({ ...content, apps: content.apps?.filter(row => row.id !== app.id) })} />)}
              {!content.apps?.length && <Button type="button" variant="outline" onClick={() => setContent({ ...content, apps: [...(content.apps ?? []), {
                id: crypto.randomUUID(), name: "", url: "", platform: "", status: "Live",
              }] })}><Plus /> Add project</Button>}
            </>}
            <div className="grid gap-2">
              <Label htmlFor="node-tags">Tags</Label>
              <div className="flex gap-2">
                <Input id="node-tags" placeholder="Separate tags with spaces or commas" value={tagInput}
                  onChange={(event) => setTagInput(event.target.value)}
                  onKeyDown={(event) => {
                    if (!event.nativeEvent.isComposing && ["Enter", ","].includes(event.key)) {
                      event.preventDefault()
                      addTags()
                    }
                  }} />
                <Button type="button" variant="outline" onClick={addTags}><Plus /> Add tags</Button>
              </div>
              {!!content.tags?.length && <div className="flex flex-wrap gap-1">{content.tags.map((tag) =>
                <Badge key={tag} variant="secondary" className="max-w-full"><span className="truncate">#{tag}</span>
                  <Button type="button" size="icon-xs" variant="ghost" aria-label={`Remove tag ${tag}`}
                    onClick={() => setContent({ ...content, tags: content.tags?.filter((item) => item !== tag) })}><X /></Button>
                </Badge>)}</div>}
            </div>
            {node.type === "pairs" && <div className="grid gap-2">
              {pairs.map((pair, index) => <div key={index} className="grid grid-cols-[1fr_2fr_auto] gap-2">
                {(["key", "value"] as const).map((field) =>
                  <Input key={field} placeholder={field === "key" ? "Key" : "Value"} aria-label={`${field} ${index + 1}`}
                    maxLength={field === "key" ? 120 : undefined} value={pair[field]}
                    onChange={(event) => setPairs(pairs.map((entry, i) => index === i ? { ...entry, [field]: event.target.value } : entry))} />)}
                <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove pair ${index + 1}`}
                  onClick={() => setPairs(pairs.filter((_, i) => i !== index))}><Trash2 /></Button>
              </div>)}
              {!pairs.length && <Button type="button" variant="outline" className="w-fit" onClick={() => setPairs([...pairs, { id: crypto.randomUUID(), key: "", value: "" }])}><Plus /> Add pair</Button>}
            </div>}
            {(node.type === "todo" || node.type === "list") && <ChecklistEditor content={content} onChange={setContent} todo={node.type === "todo"} />}
            {node.type === "palette" && <PaletteEditor colors={content.colors ?? []} onChange={(colors) => setContent({ ...content, colors })} />}
            {node.type === "markdown" && <Tabs defaultValue="write">
              <TabsList><TabsTrigger value="write">Write</TabsTrigger><TabsTrigger value="preview">Preview</TabsTrigger></TabsList>
              <TabsContent value="write"><Textarea aria-label="Markdown source" className="min-h-48 font-mono" placeholder="# Notes" value={text} onChange={(event) => setContent({ ...content, text: event.target.value })} /></TabsContent>
              <TabsContent value="preview"><Markdown text={text} /></TabsContent>
            </Tabs>}
            {node.type === "code" && <div className="grid gap-2">
              <Label>Language</Label>
              <Select value={content.language ?? "javascript"} onValueChange={(value: "javascript" | "python") => setContent({ ...content, language: value })}>
                <SelectTrigger aria-label="Language"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="javascript">JavaScript</SelectItem><SelectItem value="python">Python</SelectItem></SelectContent>
              </Select>
              <Textarea aria-label="Code source" className="min-h-48 font-mono" spellCheck={false} value={text} placeholder={content.language === "python" ? 'print("Hello")' : 'console.log("Hello")'} onChange={(event) => setContent({ ...content, text: event.target.value })} />
              <Runner key={content.language ?? "javascript"} language={content.language ?? "javascript"} cells={[text]} />
            </div>}
            {node.type === "notebook" && <div className="grid gap-2">
              <Label htmlFor="import-notebook">Import .ipynb</Label>
              <div className="flex gap-2">
                <Input id="import-notebook" type="file" accept=".ipynb" onChange={(event) => {
                  const file = event.target.files?.[0]
                  if (file) void perform(async () => {
                    const source = await file.text()
                    if (!parseNotebook(source)) throw new Error("That file is not a readable Python notebook.")
                    setContent((current) => ({ ...current, text: source }))
                  })
                  event.target.value = ""
                }} />
              </div>
              <Tabs defaultValue="cells">
                <TabsList><TabsTrigger value="cells">Cells</TabsTrigger><TabsTrigger value="source">Notebook JSON</TabsTrigger></TabsList>
                <TabsContent value="cells" className="grid gap-2">
                  {notebook?.cells.map((cell, index) => <Card key={index} className="gap-1 p-3">
                    <div className="flex items-center justify-between">
                      <Label htmlFor={`notebook-cell-${index}`} className="text-xs text-muted-foreground">{cell.cell_type === "code" ? "Python" : cell.cell_type === "markdown" ? "Markdown" : "Raw"} cell {index + 1}</Label>
                      <Button type="button" variant="ghost" size="icon-xs" aria-label={`Remove cell ${index + 1}`} onClick={() => setCells(notebook.cells.filter((_, i) => i !== index))}><X /></Button>
                    </div>
                    <Textarea id={`notebook-cell-${index}`} spellCheck={false} className="font-mono" value={cellSource(cell)}
                      onChange={(event) => setCells(notebook.cells.map((entry, i) => i === index ? { ...entry, source: event.target.value } : entry))} />
                    {cell.cell_type === "markdown" && cellSource(cell) && <Markdown text={cellSource(cell)} />}
                  </Card>)}
                  {text && !notebook ? <p className="text-sm text-muted-foreground">Check the notebook JSON.</p> : <div className="flex flex-wrap gap-2">
                    <Button type="button" size="sm" variant="outline" onClick={() => setCells([...(notebook?.cells ?? []), newCell("code")])}><Plus /> Python cell</Button>
                    <Button type="button" size="sm" variant="outline" onClick={() => setCells([...(notebook?.cells ?? []), newCell("markdown")])}><Plus /> Markdown cell</Button>
                  </div>}
                </TabsContent>
                <TabsContent value="source"><Textarea aria-label="Notebook JSON" className="min-h-48 font-mono" spellCheck={false} value={text} onChange={(event) => setContent({ ...content, text: event.target.value })} /></TabsContent>
              </Tabs>
              <Runner language="python" cells={notebook?.cells.filter((cell) => cell.cell_type === "code").map(cellSource) ?? []} />
            </div>}
            {fileKinds[node.type] && <Attachments accept={fileKinds[node.type]} files={files} busy={busy} upload={upload} remove={(id) => {
              void perform(async () => {
                await api(`/files/${id}`, "DELETE")
                const remaining = files.filter((file) => file.id !== id)
                setFiles(remaining)
                update({ files: remaining })
              })
            }} />}
          </>}
          {error && <p role="alert" className="whitespace-pre-line text-sm text-destructive">{error}</p>}
        </div>
        <DialogFooter>
          <Button type="button" variant="ghost" disabled={busy} onClick={close}>Close</Button>
          <Button type="submit" disabled={busy || !title.trim() || (!rename && node.type === "text" && !text.trim())}>{busy ? "Working…" : "Save changes"}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
}
