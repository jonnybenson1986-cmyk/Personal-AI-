// Runs code the AI wrote, away from everything else: in a hidden frame that has no origin (so
// none of this site's storage, keys or pages) and no network (netlify/shared/sandbox.ts), with the code itself in a worker
// that's thrown away afterwards, or sooner if it takes too long. Nothing reaches a server.
//
// Python is Pyodide, and its files come from a public library. The frame can't fetch them, so it
// asks here, and `supply` decides: Python's own files and packages, and nothing else. That's what
// stops code from sending anything anywhere.
import { SANDBOX_FRAME } from "../../../netlify/shared/sandbox.ts"
import pageScript from "./page.js?raw"
import { asFunction, bundlePage, type Files, isScript, program } from "./prepare.ts"
import prelude from "./prelude.py?raw"
import type { Language, Outcome } from "./report.ts"
import worker from "./worker.js?raw"

const PYODIDE = "314.0.8"
const PYODIDE_FILES = `https://cdn.jsdelivr.net/pyodide/v${PYODIDE}/full/`
/** Python itself, with what each file has to be: the browser refuses anything else. */
const CORE: Record<string, string> = {
  "pyodide.mjs": "1bb8cc14f9405aaa7cd4e00c12edd0a8539de9cc026618d6ee5a9663f367dc70",
  "pyodide.asm.mjs": "22514b8be6980e28a02c8b1d6387ce8dfe666fc4edf8d547cff5dce29ff4d972",
  "pyodide.asm.wasm": "e14d49ceca9b4a0e274ea918f3a898de2d3880b6e5573a6cfe1a2267ecc70329",
  "python_stdlib.zip": "2bd3394a145bfbbe5bbc9d9d6ab9136abbb986c6fef6c142b3a2962227aa5c28",
  "pyodide-lock.json": "5dc2fc119108bc148c7457dc86e7675b5c87e1cafd420b9c34c1eaef7b36c010",
}
const SHELF = `python-${PYODIDE}`

/** How long the site has to send the frame before the copy in the app is used. */
const FRAME_MS = 6_000

const RUN_MS: Record<Language, number> = { python: 60_000, javascript: 30_000, typescript: 30_000, html: 15_000 }
/** Getting ready, which means a download the first time. */
const READY_MS = 150_000
const MOST_FILES = 40
const MOST_BYTES = 12_000_000

export interface Job {
  language: Language
  /** Everything in its folder: text, or the bytes of a picture and so on. */
  files: Record<string, string | Uint8Array>
  /** The file to run. */
  entry: string
  input?: string
  /** For a page: a check to make once it's open. */
  test?: string
  signal: AbortSignal
  now?(doing: string): void
}

const integrity = (hash: string) => `sha256-${btoa(String.fromCharCode(...hash.match(/../g)!.map((h) => parseInt(h, 16))))}`

/** One of Python's files, kept on this device once it's been fetched. */
async function pythonFile(name: string, hash: string, signal: AbortSignal): Promise<ArrayBuffer> {
  const url = PYODIDE_FILES + name
  // (Not every browser keeps things in every mode; then it's simply fetched again.)
  const shelf = await globalThis.caches?.open(SHELF).catch(() => undefined)
  const kept = await shelf?.match(url).catch(() => undefined)
  if (kept) return kept.arrayBuffer()
  const res = await fetch(url, { signal, integrity: integrity(hash) })
  if (!res.ok) throw new Error(`Python's files couldn't be fetched (${res.status})`)
  await shelf?.put(url, res.clone()).catch(() => {})
  return res.arrayBuffer()
}

/** Python as it was in earlier versions of the app. */
async function clearOld() {
  for (const name of (await globalThis.caches?.keys()) ?? []) if (/^python-/.test(name) && name !== SHELF) await caches.delete(name)
}

interface Supplied {
  bytes: ArrayBuffer
  mime: string
}

interface Lock {
  packages: Record<string, { file_name: string; sha256: string }>
}

const decoder = new TextDecoder()

/** Gives the sandbox what it asks for, when it's one of Python's packages. */
function supplier(lock: Lock, signal: AbortSignal) {
  const known = new Map(Object.values(lock.packages).map((p) => [p.file_name, p.sha256]))
  let asked = 0
  let bytes = 0
  return async (url: string): Promise<Supplied> => {
    if (++asked > 150) throw new Error("Too many packages")
    const own = url.match(/^https:\/\/files\.invalid\/([^/?#]+)$/)?.[1]
    if (own) {
      const name = decodeURIComponent(own)
      const hash = known.get(name) ?? CORE[name]
      if (!hash) throw new Error(`Python has no file called ${name}`)
      return { bytes: await pythonFile(name, hash, signal), mime: name.endsWith(".wasm") ? "application/wasm" : "application/octet-stream" }
    }
    const index = /^https:\/\/pypi\.org\/(simple|pypi)\/[\w.-]{1,80}(\/json)?\/?$/.test(url)
    if (!index && !/^https:\/\/files\.pythonhosted\.org\/packages\/[\w./%+!-]{1,300}\.whl(\.metadata)?$/.test(url)) throw new Error("There's no internet in this sandbox, so that address can't be opened")
    const res = await fetch(url, { signal, referrerPolicy: "no-referrer", credentials: "omit", headers: index ? { accept: "application/vnd.pypi.simple.v1+json, application/json;q=0.9" } : {} })
    if (!res.ok) throw new Error(res.status === 404 ? "There's no such package" : `The package index answered ${res.status}`)
    const got = await res.arrayBuffer()
    if ((bytes += got.byteLength) > 80_000_000) throw new Error("The packages are too big")
    return { bytes: got, mime: res.headers.get("content-type") ?? "application/octet-stream" }
  }
}

// One at a time: two Pythons at once can be more than a phone has room for.
let line: Promise<unknown> = Promise.resolve()
export function runCode(job: Job): Promise<Outcome> {
  const turn = line.then(() => start(job))
  line = turn.catch(() => {})
  return turn
}

const broken = (why: string): Outcome => ({ ok: false, broke: why, ms: 0, output: [], files: [] })

async function start(job: Job): Promise<Outcome> {
  const { signal, language } = job
  signal.throwIfAborted()
  const encoder = new TextEncoder()
  const texts: Files = Object.fromEntries(Object.entries(job.files).flatMap(([p, v]) => (typeof v === "string" ? [[p, v]] : [])))

  if (language === "html") {
    const first = `<script>${pageScript.replace("__TEST__", () => JSON.stringify(job.test ? asFunction(job.test) : "").replace(/</g, "\\u003c"))}</script>`
    const { html, missing } = bundlePage(texts, job.entry, first)
    const outcome = await inFrame({ page: html }, { type: "none" }, job, {})
    return { ...outcome, missing }
  }

  const files = Object.entries(job.files).map(([path, v]) => ({ path, bytes: typeof v === "string" ? encoder.encode(v) : v }))
  if (language !== "python") {
    const { scripts, packages } = program(texts, job.entry)
    const code = new Map(scripts.map((s) => [s.path, s]))
    // (A script nothing asks for isn't turned into anything, but it's still there to be read.)
    return inFrame({ worker }, { type: "run", language, entry: job.entry, input: job.input, packages, files: files.map((f) => ({ ...f, ...(isScript(f.path) ? code.get(f.path) : {}) })) }, job, {})
  }

  job.now?.("Getting Python ready")
  const slow = setTimeout(() => job.now?.("Getting Python ready (a 6 MB download, the first time)"), 1_500)
  let core: Record<string, ArrayBuffer>
  try {
    core = Object.fromEntries(await Promise.all(Object.entries(CORE).map(async ([name, hash]) => [name, await pythonFile(name, hash, signal)] as const)))
  } catch (e) {
    signal.throwIfAborted()
    return broken(e instanceof TypeError ? "Python couldn't be downloaded: check the connection" : (e as Error).message)
  } finally {
    clearTimeout(slow)
  }
  void clearOld()
  const lock = JSON.parse(decoder.decode(core["pyodide-lock.json"])) as Lock
  return inFrame({ worker }, { type: "run", language, entry: job.entry, input: job.input, prelude, core, files }, job, { supply: supplier(lock, signal) })
}

type Message =
  | { type: "up" }
  | { type: "want"; id: number; url: string }
  | { type: "stage"; stage: string }
  | { type: "output"; parts: { text: string; error?: boolean }[] }
  | { type: "done"; ok: boolean; files: { path: string; bytes: Uint8Array }[] }
  | { type: "page"; ok: boolean; title: string; text: string; more: boolean; wide: boolean; width: number }
  | { type: "left" }
  | { type: "broke"; message: string }

/** Opens the frame, hands it the work, and collects what comes of it. */
function inFrame(first: { worker: string } | { page: string }, work: { type: string } & Record<string, unknown>, job: Job, o: { supply?(url: string): Promise<Supplied> }): Promise<Outcome> {
  const { signal, language } = job
  const page = "page" in first
  const element = document.createElement("iframe")
  // Nothing but scripts: no origin, no pop-ups, no forms, no moving this page elsewhere.
  element.setAttribute("sandbox", "allow-scripts")
  element.setAttribute("aria-hidden", "true")
  element.tabIndex = -1
  // On screen, though it can't be seen or touched: browsers stop animations in frames that aren't.
  element.style.cssText = page ? "position:fixed;right:0;bottom:0;width:390px;height:720px;opacity:0;pointer-events:none;border:0;z-index:-1" : "position:fixed;width:1px;height:1px;opacity:0;pointer-events:none;border:0;z-index:-1"
  // In development there's no /api, and the app would be opened inside itself.
  if (import.meta.env.DEV) element.srcdoc = SANDBOX_FRAME
  else element.src = "/api/sandbox"

  return new Promise<Outcome>((resolve, reject) => {
    const { port1: line, port2 } = new MessageChannel()
    let open = false
    /** The frame says when it's there. */
    const ready = (e: MessageEvent) => {
      if (open || e.source !== element.contentWindow || e.data !== "sandbox ready") return
      open = true
      clearTimeout(other)
      removeEventListener("message", ready)
      element.contentWindow!.postMessage(first, "*", [port2])
      if (page) running()
    }
    const other = setTimeout(() => {
      element.removeAttribute("src")
      element.srcdoc = SANDBOX_FRAME
    }, FRAME_MS)
    addEventListener("message", ready)
    const output: Outcome["output"] = []
    let size = 0
    let began = performance.now()
    let ended = false
    let timer: ReturnType<typeof setTimeout>
    const end = (outcome?: Partial<Outcome>, error?: unknown) => {
      if (ended) return
      ended = true
      clearTimeout(timer)
      clearTimeout(other)
      removeEventListener("message", ready)
      signal.removeEventListener("abort", stop)
      line.close()
      // Whatever is still running in it goes with it.
      element.remove()
      if (outcome) resolve({ ok: false, ms: performance.now() - began, output, files: [], ...outcome })
      else reject(error)
    }
    const stop = () => end(undefined, signal.reason)
    const limit = (ms: number, then: () => void) => {
      clearTimeout(timer)
      timer = setTimeout(then, ms)
    }
    const running = () => {
      began = performance.now()
      limit(RUN_MS[language], () => end({ late: true }))
    }
    signal.addEventListener("abort", stop)
    limit(READY_MS, () => end({ broke: "the sandbox took too long to get ready" }))

    line.onmessage = ({ data }: MessageEvent<Message>) => {
      // The code can write to this line too, so nothing on it is taken on trust.
      if (ended || !data || typeof data !== "object") return
      if (data.type === "up") line.postMessage(work)
      else if (data.type === "want" && o.supply) {
        const { id } = data
        o.supply(String(data.url)).then(
          (got) => ended || line.postMessage({ ...got, type: "have", id }),
          (e: unknown) => ended || line.postMessage({ type: "have", id, error: e instanceof TypeError ? "It couldn't be downloaded" : String((e as Error).message) }),
        )
      } else if (data.type === "stage") {
        if (data.stage === "running") running()
        job.now?.(data.stage === "running" ? `Running the ${language === "python" ? "Python" : "code"}` : "Getting its packages ready")
      } else if (data.type === "output" && Array.isArray(data.parts)) {
        for (const p of data.parts) {
          const text = String(p?.text ?? "")
          if ((size += text.length) <= 200_000) output.push({ text, error: !!p?.error })
        }
      } else if (data.type === "done" && Array.isArray(data.files)) {
        let room = MOST_BYTES
        const files = data.files.filter((f) => typeof f?.path === "string" && f.bytes instanceof Uint8Array && (room -= f.bytes.length) >= 0).slice(0, MOST_FILES)
        end({ ok: data.ok === true, files: files.map((f) => ({ path: f.path.slice(0, 200), bytes: f.bytes })) })
      } else if (data.type === "page") {
        end({ ok: data.ok === true, page: { title: String(data.title ?? ""), text: String(data.text ?? "").slice(0, 2_000), more: !!data.more, wide: !!data.wide, width: Number(data.width) || 390 } })
      } else if (data.type === "left") {
        output.push({ text: "(The page went to another address, which can't be followed in the sandbox. Links and forms that leave the page need event.preventDefault() to be tried here.)\n", error: true })
        end({ ok: false })
      } else if (data.type === "broke") end({ broke: String(data.message).slice(0, 500) })
    }
    document.body.append(element)
  })
}
