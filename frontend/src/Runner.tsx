import { useEffect, useRef, useState } from "react"
import { Play, Square } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"

function runnerDocument(language: "javascript" | "python") {
  const runtime = `${location.origin}/python/`
  const python = language === "python"
  const scriptSources = python ? `'wasm-unsafe-eval' ${runtime}` : ""
  const connect = python ? runtime : "'none'"
  const worker = `
    const output = (value) => self.postMessage({ output: String(value).slice(0, 12000) });
    const format = (value) => {
      if (typeof value === "string") return value;
      try { return JSON.stringify(value) ?? String(value); } catch { return String(value); }
    };
    onmessage = async ({ data: cells }) => {
      try {
        ${python ? `
          importScripts(${JSON.stringify(runtime + "pyodide.js")});
          const python = await loadPyodide({ indexURL: ${JSON.stringify(runtime)}, stdout: output, stderr: output });
          for (const cell of cells) {
            const value = await python.runPythonAsync(cell);
            if (value !== undefined) {
              output(value);
              value?.destroy?.();
            }
          }
        ` : `
          for (const method of ["log", "info", "warn", "error", "debug"]) {
            console[method] = (...values) => output(values.map(format).join(" "));
          }
          const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
          for (const cell of cells) {
            const value = await new AsyncFunction(cell)();
            if (value !== undefined) output(format(value));
          }
        `}
      } catch (error) {
        output(error?.stack ?? error);
      } finally {
        self.postMessage({ done: true });
      }
    };`
  return `<!doctype html>
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' blob: ${python ? scriptSources : "'unsafe-eval'"}; worker-src blob:; connect-src ${connect}; base-uri 'none'; form-action 'none'">
    <script>
      addEventListener("message", ({ source, data }) => {
        if (source !== parent || !Array.isArray(data)) return;
        const url = URL.createObjectURL(new Blob([${JSON.stringify(worker)}], { type: "text/javascript" }));
        const worker = new Worker(url);
        worker.onmessage = ({ data }) => parent.postMessage(data, "*");
        worker.onerror = (event) => parent.postMessage({ output: event.message, done: true }, "*");
        worker.postMessage(data);
      });
    </script>`
}

export function Runner({ language, cells }: { language: "javascript" | "python"; cells: string[] }) {
  const frame = useRef<HTMLIFrameElement>(null)
  const source = useRef<string[]>([])
  const timer = useRef<number | undefined>(undefined)
  const [running, setRunning] = useState(false)
  const [output, setOutput] = useState<string | null>(null)

  useEffect(() => {
    function receive(event: MessageEvent) {
      if (event.source !== frame.current?.contentWindow || event.origin !== "null" || !event.data) return
      if (typeof event.data.output === "string") {
        setOutput((previous) => ((previous ? previous + "\n" : "") + event.data.output.slice(0, 12000)).slice(0, 24000))
      }
      if (event.data.done === true) {
        window.clearTimeout(timer.current)
        setRunning(false)
      }
    }
    window.addEventListener("message", receive)
    return () => {
      window.removeEventListener("message", receive)
      window.clearTimeout(timer.current)
    }
  }, [])

  function stop(message: string) {
    window.clearTimeout(timer.current)
    setRunning(false)
    setOutput((previous) => [previous, message].filter(Boolean).join("\n"))
  }

  return (
    <div className="grid gap-2">
      <div className="flex items-center gap-2">
        <Button type="button" size="sm" variant="secondary" disabled={running || !cells.some((cell) => cell.trim())}
          onClick={() => {
            source.current = cells
            setOutput("")
            setRunning(true)
            timer.current = window.setTimeout(() => stop("Execution timed out."), 30_000)
          }}><Play /> {running ? "Running…" : "Run code"}</Button>
        {running && <Button type="button" size="sm" variant="ghost" onClick={() => stop("Execution stopped.")}><Square /> Stop</Button>}
      </div>
      {output !== null && <Card className="max-h-52 overflow-auto rounded-xl bg-background p-3">
        <pre className="whitespace-pre-wrap break-all font-mono text-xs" aria-live="polite">{output || (running ? "Waiting for output…" : "Finished.")}</pre>
      </Card>}
      {running && <iframe ref={frame} title="Code sandbox" hidden sandbox="allow-scripts" srcDoc={runnerDocument(language)}
        onLoad={() => frame.current?.contentWindow?.postMessage(source.current, "*")} />}
    </div>
  )
}
