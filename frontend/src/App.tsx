import { useSync } from "./SyncManager"
import { CloudDownload, RefreshCw, Settings2 } from "lucide-react"
import { lazy, Suspense, useEffect, useState } from "react"
import type { FormEvent } from "react"
import { ArrowRight, PanelLeftClose, CircleHelp, LayoutGrid, LockKeyhole, LogOut, MoreHorizontal, Pencil, Plus, Trash2 } from "lucide-react"
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Textarea } from "@/components/ui/textarea"
import { api, errorText } from "./board"
import type { Space } from "./board"

const Canvas = lazy(() => import("./Canvas"))

function Brand() {
  return <div className="flex items-center gap-2.5">
    <span className="grid size-9 place-items-center rounded-[11px] bg-primary text-primary-foreground"><img src="/logo.svg" alt="" className="size-9 invert" /></span>
    <span className="text-[17px] font-semibold tracking-tight">Moodboard</span>
  </div>
}

function SignIn({ signedIn, setup }: { signedIn: () => void; setup: boolean }) {
  const [password, setPassword] = useState("")
  const [confirmation, setConfirmation] = useState("")
  const setupToken = setup ? new URLSearchParams(location.hash.slice(1)).get("setup") : undefined
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (setup && password !== confirmation) {
      setError("Passwords do not match. Please try again.")
      return
    }
    setBusy(true)
    setError("")
    try {
      await api("/session", "POST", { password, setupToken })
      if (setup) history.replaceState(null, "", location.pathname)
      signedIn()
    } catch (failure) { setError(errorText(failure)) } finally { setBusy(false) }
  }
  return <main className="grid min-h-dvh bg-background lg:grid-cols-[1.04fr_1fr]">
    <div className="flex min-h-dvh flex-col px-6 py-6 sm:px-10 sm:py-9 lg:px-12">
      <Brand />
      <div className="m-auto w-full max-w-sm py-10">
        <span className="mb-5 grid size-11 place-items-center rounded-xl border bg-card text-primary"><LockKeyhole className="size-5" /></span>
        <h1 className="text-3xl font-semibold tracking-[-0.04em] sm:text-4xl">{setup ? "Set your password" : "Open your workspace"}</h1>
        {setup && !setupToken ? <p className="mt-3 text-sm text-muted-foreground">Run start.bat on your computer and set your password in the tab it opens. Then refresh this page.</p> : <>
        <p className="mt-3 text-sm text-muted-foreground">{setup ? "Choose a password of at least 12 characters for your private workspace." : "Enter your workspace password to continue."}</p>
        <form className="mt-7 grid gap-3" onSubmit={submit}>
          <Label htmlFor="password">Password</Label>
          <Input id="password" type="password" autoComplete={setup ? "new-password" : "current-password"} autoFocus required minLength={setup ? 12 : undefined} maxLength={256} value={password}
            onChange={(event) => setPassword(event.target.value)} className="h-11" />
          {setup && <>
            <Label htmlFor="confirmation">Confirm password</Label>
            <Input id="confirmation" type="password" required autoComplete="new-password" maxLength={256} value={confirmation}
              onChange={(event) => setConfirmation(event.target.value)} className="h-11" />
          </>}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <Button type="submit" disabled={busy} className="mt-2 h-11 justify-between">{busy ? "Opening…" : setup ? "Set password" : "Sign in"}<ArrowRight /></Button>
        </form>
        </>}
      </div>
    </div>
    <div aria-hidden="true" className="login-board relative m-3 hidden overflow-hidden rounded-3xl border lg:block">
      <div className="login-orbit">
        <div className="login-line login-line-one" /><div className="login-line login-line-two" />
        <div className="login-tile login-tile-one"><img src="/logo.svg" alt="" className="size-14" /></div>
        <div className="login-tile login-tile-two"><LayoutGrid /></div>
        <div className="login-tile login-tile-three"><div /><div /><div /></div>
      </div>
    </div>
  </main>
}

function SpaceEditor({ space, close, saved }: { space?: Space; close: () => void; saved: (space: Space) => void }) {
  const [name, setName] = useState(space?.name ?? "")
  const [description, setDescription] = useState(space?.description ?? "")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setError("")
    try {
      const value = await api<Space>(space ? `/spaces/${space.id}` : "/spaces", space ? "PATCH" : "POST", { name, description })
      saved(value)
    } catch (failure) { setError(errorText(failure)) } finally { setBusy(false) }
  }
  return <Dialog open onOpenChange={(open) => { if (!open && !busy) close() }}>
    <DialogContent>
      <DialogHeader><DialogTitle>{space ? "Edit space" : "Create a space"}</DialogTitle>
        <DialogDescription>{space ? "Change the name or description of this space." : "Give your canvas a name and an optional description."}</DialogDescription></DialogHeader>
      <form onSubmit={submit} className="grid gap-4">
        <div className="grid gap-2"><Label htmlFor="space-name">Name</Label><Input id="space-name" required maxLength={120} value={name} onChange={(event) => setName(event.target.value)} /></div>
        <div className="grid gap-2"><Label htmlFor="space-description">Description</Label><Textarea id="space-description" maxLength={3000} value={description} onChange={(event) => setDescription(event.target.value)} /></div>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <DialogFooter><Button type="button" variant="ghost" disabled={busy} onClick={close}>Cancel</Button>
          <Button type="submit" disabled={busy || !name.trim()}>{space ? "Save changes" : "Create space"}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
}

function Workspace({ logout }: { logout?: () => Promise<void> }) {
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem("moodboard:sidebar") === "hidden")
  const [mobile, setMobile] = useState(() => window.matchMedia("(max-width: 767px)").matches)
  const [drawerOpen, setDrawerOpen] = useState(false)

  useEffect(() => {
    const media = window.matchMedia("(max-width: 767px)")
    const sync = () => {
      setMobile(media.matches)
      setDrawerOpen(false)
    }
    media.addEventListener("change", sync)
    return () => media.removeEventListener("change", sync)
  }, [])

  function toggleSidebar() {
    if (mobile) setDrawerOpen(open => !open)
    else {
      localStorage.setItem("moodboard:sidebar", collapsed ? "open" : "hidden")
      setCollapsed(!collapsed)
    }
  }

  const [spaces, setSpaces] = useState<Space[]>([])
  const [choice, setChoice] = useState(() => localStorage.getItem("moodboard:space") ?? "")
  const [edit, setEdit] = useState<Space | "new" | null>(null)
  const [remove, setRemove] = useState<Space | null>(null)
  const [help, setHelp] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [retry, setRetry] = useState(0)
  const [error, setError] = useState("")
  const selected = spaces.find((space) => space.id === choice) ?? spaces[0]

  useEffect(() => {
    let active = true
    api<Space[]>("/spaces").then((value) => { if (active) setSpaces(value) }).catch((failure) => {
      if (active) { setError(errorText(failure)); setLoadError(true) }
    }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [retry])

  function choose(id: string) {
    setDrawerOpen(false)
    setChoice(id)
    localStorage.setItem("moodboard:space", id)
  }

  function saveSpace(space: Space) {
    setSpaces((current) => current.some((item) => item.id === space.id)
      ? current.map((item) => item.id === space.id ? space : item) : [...current, space])
    choose(space.id)
    setEdit(null)
  }
  const sync = useSync(spaces, id => {
    if (id) choose(id)
    setRetry(value => value + 1)
  })
  const sidebar = (
    <aside id="workspace-sidebar" aria-label="Moodboard" className="flex h-full min-h-0 w-[234px] max-w-full shrink-0 flex-col border-r bg-sidebar px-3 py-4">
      <div className="flex items-center justify-between pl-1">
        <Brand />
        <Button variant="ghost" size="icon-sm" title="Hide sidebar" aria-label="Hide sidebar"
          aria-controls="workspace-sidebar" aria-expanded onClick={toggleSidebar}><PanelLeftClose /></Button>
      </div>
      <div className="mt-8 flex items-center justify-between px-2">
        <span className="text-[11px] font-medium tracking-[0.14em] text-muted-foreground uppercase">Spaces</span>
        <Button variant="ghost" size="icon-sm" aria-label="Create space" onClick={() => setEdit("new")}><Plus /></Button>
      </div>
      <ScrollArea className="mt-2 min-h-0 flex-1">
        <nav aria-label="Spaces" className="grid gap-1 py-0.5">
          {spaces.map(space => <div key={space.id}
            className={`flex min-w-0 items-center gap-1 rounded-lg pr-1 ${selected?.id === space.id ? "bg-primary/12 text-primary" : "text-muted-foreground hover:bg-sidebar-accent"}`}>
            <Button variant="ghost" aria-current={selected?.id === space.id ? "page" : undefined}
              title={[space.name, space.description].filter(Boolean).join("\n")}
              className="h-10 min-w-0 flex-1 justify-start gap-2.5 px-2.5"
              onClick={() => choose(space.id)}><LayoutGrid className="size-4" /><span className="truncate">{space.name}</span></Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${space.name}`}><MoreHorizontal /></Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" sideOffset={4} collisionPadding={12}>
                <DropdownMenuItem onSelect={() => setEdit(space)}><Pencil /> Edit space</DropdownMenuItem>
                {sync.enabled && <DropdownMenuItem onSelect={() => { setDrawerOpen(false); sync.open(space.id) }}><Settings2 /> Sync settings</DropdownMenuItem>}
                {sync.rows.some(s => s.id === space.id && s.mode !== "local") && <DropdownMenuItem onSelect={() => { setDrawerOpen(false); sync.now(space.id) }}><RefreshCw /> Sync now</DropdownMenuItem>}
                <DropdownMenuItem variant="destructive" onSelect={() => setRemove(space)}><Trash2 /> Delete space</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>)}
        </nav>
      </ScrollArea>
      <div className="mt-4 grid gap-1 border-t pt-3">
        {sync.enabled && <Button variant="ghost" className="justify-start" onClick={() => { setDrawerOpen(false); sync.open() }}><RefreshCw />{sync.label}</Button>}
        <Button variant="ghost" className="justify-start text-muted-foreground" onClick={() => setHelp(true)}><CircleHelp /> Canvas controls</Button>
        {logout && <Button variant="ghost" className="justify-start text-muted-foreground" onClick={() => void logout().catch((failure) => setError(errorText(failure)))}><LogOut /> Sign out</Button>}
      </div>
    </aside>
  )
  const showLogo = mobile || collapsed
  return <div className="flex h-dvh min-h-0 overflow-hidden">
    {mobile ? <Dialog open={drawerOpen} onOpenChange={setDrawerOpen}>
      <DialogContent showCloseButton={false} className="inset-y-0 left-0 flex h-dvh w-[234px] max-w-full translate-x-0 translate-y-0 flex-col gap-0 rounded-none border-0 p-0">
        <DialogTitle className="sr-only">Moodboard sidebar</DialogTitle>
        <DialogDescription className="sr-only">Choose or manage spaces.</DialogDescription>
        {sidebar}
      </DialogContent>
    </Dialog> : !collapsed && sidebar}
    <main className="relative flex min-w-0 flex-1 flex-col" data-logo={showLogo}>
      {showLogo && <Button size="icon" className="absolute top-4 left-4 z-20 size-9 rounded-[11px] shadow-sm sm:top-6 sm:left-6"
        title="Show sidebar" aria-label="Show sidebar" aria-controls="workspace-sidebar"
        aria-expanded={mobile && drawerOpen} onClick={toggleSidebar}>
        <img src="/logo.svg" alt="" className="size-9 invert" />
      </Button>}
      {selected ? <Suspense fallback={<div className="empty-grid grid flex-1 place-items-center text-sm text-muted-foreground">Opening canvas…</div>}>
        <Canvas key={selected.id + retry} space={selected} />
      </Suspense>
        : <div className="empty-grid grid flex-1 place-items-center p-5 text-center">
          <Card className="grid max-w-sm justify-items-center gap-3 rounded-2xl border p-8 shadow-2xl shadow-black/30">
            <span className="grid size-13 place-items-center rounded-xl bg-primary/12 text-primary"><LayoutGrid className="size-6" /></span>
            <h2 className="text-xl font-semibold tracking-tight">{loading ? "Loading spaces…" : loadError ? "Spaces unavailable" : "Create your first space"}</h2>
            {!loading && (loadError
              ? <Button variant="outline" onClick={() => { setError(""); setLoadError(false); setLoading(true); setRetry((count) => count + 1) }}>Try again</Button>
              : <><p className="text-sm text-muted-foreground">Give a project or collection its own canvas.</p><Button className="mt-2" onClick={() => setEdit("new")}><Plus /> Create space</Button></>)}
            {sync.enabled && <Button variant="outline" onClick={sync.browse}><CloudDownload /> Download existing cloud spaces</Button>}
          </Card>
        </div>}
      {error && <p role="alert" className="absolute right-4 bottom-16 z-20 rounded-lg border bg-card px-3 py-2 text-sm text-destructive">{error}</p>}
    </main>
    {sync.enabled && sync.dialog}
    {edit && <SpaceEditor space={edit === "new" ? undefined : edit} close={() => setEdit(null)} saved={saveSpace} />}
    <Dialog open={help} onOpenChange={setHelp}>
      <DialogContent>
        <DialogHeader><DialogTitle>Canvas controls</DialogTitle><DialogDescription>Move around and organize your space.</DialogDescription></DialogHeader>
        <ul className="grid list-disc gap-2 pl-5 text-sm text-muted-foreground">
          <li>Use the three dots beside a space to edit or delete it. Hide the sidebar for more room and click the Moodboard icon to bring it back.</li>
          <li>Drag an empty area or scroll to pan. Use the controls in the lower-right to zoom and fit all nodes.</li>
          <li>Ctrl/Cmd-click cards or hold Shift and drag a box to select several. Drag the selection to move it.</li>
          <li>Search this space by title, filename or content. Combine words and exact tags like logo #blue #draft to match all of them. Press Enter to select and frame matches.</li>
          <li>Drag a card to move it. Double-click to edit its contents.</li>
          <li>Drag from one node’s right handle to another node’s left handle to connect them.</li>
          <li>Drag a right dot to a left dot. Select a node to highlight its direct connections.</li>
          <li>Add Text for headings or labels. Drag near a center or edge and release on a pink guide to align. Hold Alt to move freely.</li>
          <li>Use Add task for multiple tasks in a To-do. Drag a task's right dot to another task or node. The bottom dots connect the whole To-do.</li>
          <li>Right-click a node for details, renaming and editing. Select it and drag a corner to resize. Click a color to pick a new shade. Change project status directly on the card.</li>
          <li>Right-click the canvas, a node, or a connection for more actions.</li>
        </ul>
      </DialogContent>
    </Dialog>
    <AlertDialog open={Boolean(remove)} onOpenChange={(open) => { if (!open) setRemove(null) }}>
      <AlertDialogContent><AlertDialogHeader><AlertDialogTitle>Delete {remove?.name}?</AlertDialogTitle>
        <AlertDialogDescription>{sync.enabled ? "This deletes this PC's copy, including unsynced edits and files. Any cloud copy stays in place." : "This deletes the space and all its nodes, connections, and files."}</AlertDialogDescription>
      </AlertDialogHeader><AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel>
        <AlertDialogAction variant="destructive" onClick={() => {
          const space = remove
          if (!space) return
          void api(`/spaces/${space.id}`, "DELETE").then(() => setSpaces((current) => current.filter((item) => item.id !== space.id)))
            .catch((failure) => setError(errorText(failure)))
        }}>Delete space</AlertDialogAction>
      </AlertDialogFooter></AlertDialogContent>
    </AlertDialog>
  </div>
}

export default function App() {
  const [authenticated, setAuthenticated] = useState<boolean | null>(null)
  const [needsSetup, setNeedsSetup] = useState(false)
  const [error, setError] = useState("")
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    let active = true
    const expire = () => setAuthenticated(false)
    window.addEventListener("moodboard-session-expired", expire)
    api<{ authenticated: boolean; needsSetup?: boolean }>("/session").then((session) => {
      if (active) {
        setNeedsSetup(session.needsSetup === true)
        setAuthenticated(session.authenticated)
      }
    })
      .catch((failure) => { if (active) setError(errorText(failure)) })
    return () => {
      active = false
      window.removeEventListener("moodboard-session-expired", expire)
    }
  }, [retry])

  if (authenticated === null) return <main className="empty-grid grid min-h-dvh place-items-center">
    <Card className="grid justify-items-center gap-4 p-6">
      <Brand />
      <p className="text-sm text-muted-foreground">{error || "Opening workspace…"}</p>
      {error && <Button variant="outline" onClick={() => { setError(""); setRetry((count) => count + 1) }}>Try again</Button>}
    </Card>
  </main>
  if (!authenticated) return <SignIn setup={needsSetup} signedIn={() => {
    setNeedsSetup(false)
    setAuthenticated(true)
  }} />
  return <Workspace logout={async () => {
    await api("/session", "DELETE")
    setAuthenticated(false)
  }} />
}
