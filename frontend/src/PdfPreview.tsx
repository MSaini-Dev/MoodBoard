import { useEffect, useRef, useState } from "react"
import { ChevronLeft, ChevronRight } from "lucide-react"
import { getDocument, GlobalWorkerOptions } from "pdfjs-dist"
import worker from "pdfjs-dist/build/pdf.worker.min.mjs?url"
import { Button } from "@/components/ui/button"
import { fileUrl } from "./board"

GlobalWorkerOptions.workerSrc = worker

export default function PdfPreview({ id }: { id: string }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [page, setPage] = useState(1)
  const [total, setTotal] = useState(0)
  const [error, setError] = useState("")
  const [loaded, setLoaded] = useState(false)

  useEffect(() => {
    let alive = true
    const task = getDocument({ url: fileUrl(id) })
    let cancelRender: (() => void) | undefined
    void task.promise.then(async (pdf) => {
      if (!alive) return
      setTotal(pdf.numPages)
      const pdfPage = await pdf.getPage(page)
      if (!alive || !canvas.current) return
      const view = pdfPage.getViewport({ scale: 1 })
      const viewport = pdfPage.getViewport({ scale: 900 / view.width })
      canvas.current.width = Math.ceil(viewport.width)
      canvas.current.height = Math.ceil(viewport.height)
      const rendering = pdfPage.render({ canvas: canvas.current, viewport })
      cancelRender = () => rendering.cancel()
      await rendering.promise
      if (alive) setLoaded(true)
    }).catch(() => {
      if (alive) setError("Preview unavailable. Download the PDF to open it.")
    })
    return () => {
      alive = false
      cancelRender?.()
      void task.destroy().catch(() => {})
    }
  }, [id, page])

  return <div className="grid gap-2">
    {error && <p className="text-sm text-muted-foreground">{error}</p>}
    {!loaded && !error && <p className="text-sm text-muted-foreground">Loading PDF…</p>}
    <div className="max-h-96 overflow-auto rounded-lg bg-background">
      <canvas ref={canvas} className={loaded && !error ? "mx-auto block max-w-full" : "hidden"} aria-label={`PDF page ${page}`} />
    </div>
    {total > 1 && !error && <div className="flex items-center justify-center gap-3 text-xs">
      <Button type="button" size="icon-sm" variant="ghost" aria-label="Previous page" disabled={page <= 1} onClick={() => setPage(page - 1)}><ChevronLeft /></Button>
      {page} / {total}
      <Button type="button" size="icon-sm" variant="ghost" aria-label="Next page" disabled={page >= total} onClick={() => setPage(page + 1)}><ChevronRight /></Button>
    </div>}
  </div>
}
