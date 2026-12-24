import { useCallback, useEffect, useRef, useState } from "react"
import { CloudDownload, RefreshCw, Settings2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { api, errorText, nodeTypes, type Space } from "./board"

const modes = { local: "Local only", manual: "Manual", auto: "Automatic" }
type Policy = { mode: keyof typeof modes; media: "drive" | "supabase"; excluded: string[] }
type Status = Policy & { id: string; synced?: string; linked: boolean; pending: string[] }
type Info = { enabled: boolean; drive: boolean; spaces: Status[]; available: Space[] }
type Conflict = { id: string; revision: string; conflicts: string[] }
type Result = Partial<Conflict> & { changed?: boolean }

export function useSync(spaces: Space[], reload: (id?: string) => void) {
  const [info, setInfo] = useState<Info>()
  const [page, setPage] = useState("")
  const [catalog, setCatalog] = useState<Space[]>()
  const [selected, setSelected] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState("")
  const [failure, setFailure] = useState("")
  const [conflict, setConflict] = useState<Conflict>()
  const [confirm, setConfirm] = useState("")
  const lock = useRef(false)
  const sequence = useRef(0)
  const refresh = useCallback(async () => {
    const request = ++sequence.current
    const next = await api<Info>("/sync")
    if (sequence.current === request) setInfo(next)
  }, [])
  useEffect(() => {
    const update = () => void refresh().catch(e => setFailure(errorText(e)))
    update()
    let timer: number
    function changed() {
      clearTimeout(timer)
      timer = window.setTimeout(update, 550)
    }
    window.addEventListener("moodboard-local-change", changed)
    return () => { clearTimeout(timer); window.removeEventListener("moodboard-local-change", changed) }
  }, [refresh])

  const rows = info?.spaces ?? []
  const row = rows.find(s => s.id === page)
  const name = (id: string) => spaces.find(s => s.id === id)?.name ?? "Space"
  const pending = rows.reduce((n, s) => n + (s.mode === "local" ? 0 : s.pending.length), 0)
  function open(id = "manager") {
    setPage(id)
    setConfirm("")
    setNotice("")
    setSelected([])
    void refresh().catch(e => setFailure(errorText(e)))
  }
  async function execute(ids: string[], action = "sync", options: object = {}, automatic = false) {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setFailure("")
    setNotice("")
    setConflict(undefined)
    try {
      if (action === "list") {
        setCatalog((await api<Info>("/sync?cloud=1")).available)
        return
      }
      for (const id of ids) {
        const result = await api<Result>("/sync/" + id, "POST", { action, ...options })
        if (result.conflicts && result.revision) {
          setConflict({ id, conflicts: result.conflicts, revision: result.revision })
          return
        }
        if (result.changed || action === "restore" || "choice" in options) reload(action === "restore" ? id : undefined)
        if (action === "restore") setCatalog(old => old?.filter(s => s.id !== id))
        setSelected(old => old.filter(key => key !== id))
      }
      if (!automatic) setNotice(action === "settings" ? "Settings saved on this PC." : action === "unlink" ? "Cloud space removed. Local copy kept." : action === "restore" ? "Downloaded to this PC." : "Sync complete.")
      setConfirm("")
    } catch (e) { setFailure(errorText(e)) }
    finally {
      await refresh().catch(e => setFailure(errorText(e)))
      setBusy(false)
      lock.current = false
    }
  }
  // Only opted-in spaces can initiate network writes after a quiet period.
  const runAuto = useRef(execute)
  useEffect(() => { runAuto.current = execute })
  useEffect(() => {
    if (page || busy || failure || conflict) return
    const ids = info?.spaces?.filter(s => s.mode === "auto" && s.pending.length).map(s => s.id)
    if (!ids?.length) return
    const timer = setTimeout(() => void runAuto.current(ids, "sync", {}, true), 8000)
    return () => clearTimeout(timer)
  }, [info, page, busy, failure, conflict])

  const choose = (id: string, on: boolean) => setSelected(old => on ? [...old, id] : old.filter(v => v !== id))
  const save = (update: Partial<Policy>) => row && void execute([row.id], "settings", {
    mode: row.mode, media: row.media, excluded: row.excluded, ...update,
  })
  function now(id: string) {
    open(id)
    void execute([id])
  }
  function browse() {
    open()
    void execute([], "list")
  }
  const dialog = <Dialog open={!!page} onOpenChange={value => { if (!value && !busy) setPage("") }}>
    <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg" showCloseButton={!busy}>
      <DialogTitle className="break-words pr-6">{row ? name(row.id) : "Sync spaces"}</DialogTitle>
      <DialogDescription>Edits are saved on this PC. {info?.drive ? "Drive credentials saved." : "Run connect-drive.bat to enable Google Drive."}</DialogDescription>
      {busy && <p role="status" className="flex items-center gap-2 text-sm"><RefreshCw className="size-4 animate-spin" /> Working…</p>}
      {notice && <p role="status" className="text-sm">{notice}</p>}
      {failure && <p role="alert" className="text-sm text-destructive">{failure}</p>}
      <fieldset disabled={busy} className="grid min-w-0 gap-4 text-sm">
        {conflict ? <>
          <p>Both versions of <strong>{name(conflict.id)}</strong> changed. Choose how to resolve these fields.</p>
          <ul className="max-h-40 overflow-auto rounded-md border p-3">{conflict.conflicts.map((c,i) => <li key={i} className="break-all">{c}</li>)}</ul>
          {["both","local","cloud"].map((choice,i) => <Button key={choice} variant={i ? "outline" : "default"}
            onClick={() => void execute([conflict.id], "sync", { choice, revision: conflict.revision })}>
            {["Keep both · save a local copy", "Use my edits", "Use cloud edits"][i]}</Button>)}
          <Button variant="ghost" onClick={() => { setConflict(undefined); setFailure("Sync paused. Review your changes and retry.") }}>Resolve later</Button>
        </> : row ? <>
          <div className="flex items-center justify-between">Sync mode
            <Select value={row.mode} onValueChange={mode => save({ mode: mode as Policy["mode"] })}>
              <SelectTrigger aria-label="Sync mode"><SelectValue /></SelectTrigger>
              <SelectContent>{Object.entries(modes).map(([key,label]) => <SelectItem key={key} value={key}>{label}</SelectItem>)}</SelectContent>
            </Select></div>
          <p className="text-xs text-muted-foreground">{row.mode === "local" ? "Nothing uploads. Any existing cloud copy stays in place." : row.mode === "auto" ? "Sync runs after 8 seconds without edits while the app is open and this dialog is closed." : "Only Sync now or Sync selected sends and receives changes."}</p>
          {row.mode !== "local" && <>
            <div className="flex items-center justify-between">New attachments
              <Select value={row.media} onValueChange={media => save({ media: media as Policy["media"] })}>
                <SelectTrigger aria-label="New attachments"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="drive">Google Drive</SelectItem><SelectItem value="supabase">Supabase Storage</SelectItem></SelectContent>
              </Select></div>
            <details><summary className="cursor-pointer">Included node types · {Object.keys(nodeTypes).length - row.excluded.length}</summary>
              <p className="my-2 text-xs text-muted-foreground">Unchecked types and their links stay separate. Existing cloud copies remain. Avoid syncing private credentials.</p>
              <div className="grid grid-cols-2 gap-2">{Object.entries(nodeTypes).map(([key,t]) => <label key={key} className="flex items-center gap-2">
                <Checkbox checked={!row.excluded.includes(key)} onCheckedChange={on => save({ excluded: on ? row.excluded.filter(k => k !== key) : [...row.excluded,key] })} />{t.label}</label>)}</div>
            </details>
            <details><summary className="cursor-pointer">{row.pending.length} pending changes</summary>
              <ul className="mt-2 max-h-36 overflow-auto text-muted-foreground">{row.pending.map((p,i) => <li className="break-words" key={i}>{p}</li>)}</ul></details>
            {row.synced && <p className="text-xs text-muted-foreground">Last sync · {new Date(row.synced).toLocaleString()}</p>}
            <Button onClick={() => void execute([page])}><RefreshCw /> Sync now</Button>
          </>}
          <Button asChild variant="outline"><a href={"/api/sync/" + page + "/export"} download>Export JSON without media</a></Button>
          {row.linked && <details><summary className="cursor-pointer text-destructive">Remove cloud copy</summary>
            <p className="my-2">Deletes this space from Supabase. Local files and Drive originals remain. Type the space name to confirm.</p>
            <Input aria-label="Confirm space name" value={confirm} onChange={e => setConfirm(e.target.value)} />
            <Button className="mt-2" variant="destructive" disabled={confirm !== name(page)} onClick={() => void execute([page],"unlink",{confirm})}>Remove from cloud</Button></details>}
          <Button variant="ghost" onClick={() => open()}>All spaces</Button>
        </> : <>
          {rows.map(s => <div className="flex min-w-0 items-center gap-3" key={s.id}>
            <Checkbox aria-label={"Select " + name(s.id)} disabled={s.mode === "local" || busy} checked={selected.includes(s.id)} onCheckedChange={on => choose(s.id, !!on)} />
            <div className="min-w-0 flex-1"><p className="truncate font-medium">{name(s.id)}</p>
              <p className="text-xs text-muted-foreground">{modes[s.mode]}{s.mode !== "local" && " · " + s.pending.length + " pending"}</p></div>
            <Button variant="ghost" size="icon" aria-label={"Settings for " + name(s.id)} onClick={() => open(s.id)}><Settings2 /></Button>
          </div>)}
          {!!rows.length && <Button disabled={!selected.length} onClick={() => void execute(selected)}><RefreshCw /> Sync selected ({selected.length})</Button>}
          <Button variant="outline" onClick={browse}><CloudDownload /> Cloud spaces</Button>
          {catalog && (!catalog.length ? <p>No other spaces in the cloud.</p> : catalog.map(s => <div className="flex items-center justify-between gap-2" key={s.id}>
            <span className="truncate">{s.name}</span><Button size="sm" variant="secondary" onClick={() => void execute([s.id],"restore")}>Download</Button></div>))}
        </>}
      </fieldset>
    </DialogContent>
  </Dialog>
  return { enabled: info?.enabled, dialog, open, browse, now, rows, label: conflict || failure ? "Review sync" : busy ? "Syncing…" : "Sync spaces" + (pending ? " · " + pending : "") }
}
