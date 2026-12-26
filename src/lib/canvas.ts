import { createSignal } from "solid-js"
import { isIOS, standalone } from "./install"

export interface CanvasDoc {
  title: string
  lang: string
  code: string
  /** Opened to be run, rather than just looked at. */
  run?: boolean
  /** A page of a project: the page put together with its files, and those files, for its links. */
  page?: string
  files?: Record<string, string>
}

/** The code or page open in the side canvas, if any. */
export const [canvas, setCanvas] = createSignal<CanvasDoc>()

export function download(name: string, data: Blob | string, type = "text/plain") {
  const blob = typeof data === "string" ? new Blob([data], { type }) : data
  // In an app added to an iPhone's home screen, a download link opens a dead-end viewer; the
  // share sheet (Save to Files, Save Image…) is the way to keep a file there.
  if (isIOS() && standalone()) {
    const file = new File([blob], name, { type: blob.type || type })
    if (navigator.canShare?.({ files: [file] })) {
      navigator.share({ files: [file] }).catch((e: DOMException) => {
        // Only when sharing wasn't allowed (e.g. no recent tap) fall back to the link.
        if (e?.name === "NotAllowedError") linkDownload(name, blob)
      })
      return
    }
  }
  linkDownload(name, blob)
}

function linkDownload(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

// Runs first in a previewed page and tells the app about its errors, so they can be shown and fixed.
const REPORTER = `<script>(()=>{const s=(m,l)=>parent.postMessage({previewError:String(m).slice(0,500),line:l||0},"*");addEventListener("error",e=>e.message?s(e.message,e.lineno):e.target&&e.target!==window&&s("Couldn't load "+(e.target.src||e.target.href||e.target.tagName)),true);addEventListener("unhandledrejection",e=>s(e.reason&&e.reason.message||e.reason));const c=console.error;console.error=(...a)=>{s(a.map(x=>x&&x.message||x).join(" "));c(...a)}})()</script>`

/**
 * What a sealed preview lacks: storage (kept only while it's open), links between a project's own
 * pages, and something to stop a loop that never ends (its loops are marked by watchLoops).
 */
const HELPER = `<script>(()=>{for(const n of ["localStorage","sessionStorage"]){try{window[n].length}catch{const m=new Map;Object.defineProperty(window,n,{value:{getItem:k=>m.get(String(k))??null,setItem:(k,v)=>{m.set(String(k),String(v))},removeItem:k=>{m.delete(String(k))},clear:()=>m.clear(),key:i=>[...m.keys()][i]??null,get length(){return m.size}}})}}let t=performance.now(),i=0;setInterval(()=>t=performance.now(),50);window.__going=()=>{if(++i%256===0&&performance.now()-t>5000){t=performance.now();throw new Error("A loop went on for more than 5 seconds, so it was stopped")}};addEventListener("click",e=>{const a=e.target.closest&&e.target.closest("a[href]"),h=a&&a.getAttribute("href");if(h&&!e.defaultPrevented&&!/^([a-z][a-z\\d+.-]*:|\\/\\/|#)/i.test(h)){e.preventDefault();parent.postMessage({openPage:h},"*")}})})()</script>`

/** Opens a page of a project in the canvas, with its styles, scripts and pictures. */
export async function openPage(files: Record<string, string>, path: string) {
  const { bundlePage } = await import("./sandbox/prepare")
  setCanvas({ title: path, lang: "html", code: files[path], page: bundlePage(files, path).html, files })
}

/** Follows a link from one of a project's pages to another. Says whether there was one. */
export async function followLink(doc: CanvasDoc, href: string) {
  if (!doc.files) return false
  const { fileFor } = await import("./sandbox/prepare")
  const plain = href.replace(/[?#].*$/, "") || "/"
  const paths = new Set(Object.keys(doc.files))
  const path = [plain, `${plain.replace(/\/$/, "")}/index.html`, `${plain}.html`].map((p) => fileFor(paths, doc.title, p)).find((p) => p && /\.html?$/i.test(p))
  if (path) await openPage(doc.files, path)
  return !!path
}

/** The preview document with error reporting added. It's one line, so line numbers stay right. */
export function watchedDocument(doc: CanvasDoc) {
  const html = previewDocument(doc)
  // After the doctype, which has to come first.
  const at = html.match(/^\s*<!doctype[^>]*>/i)?.[0].length ?? 0
  return html.slice(0, at) + REPORTER + HELPER + html.slice(at)
}

/**
 * A page for opening a preview in its own tab. The code still runs in a sandboxed frame: a tab
 * opened straight on it would count as this site, and could read the keys saved here.
 */
export function standalonePage(doc: CanvasDoc) {
  const attr = (t: string) => t.replace(/&/g, "&amp;").replace(/"/g, "&quot;")
  const title = doc.title.replace(/[<>&]/g, " ")
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>html,body,iframe{margin:0;width:100%;height:100%;border:0;display:block}</style></head><body><iframe title="Preview" sandbox="allow-scripts allow-forms allow-modals allow-popups" srcdoc="${attr(HELPER + previewDocument(doc))}"></iframe></body></html>`
}

/** A full HTML document for the sandboxed preview; bare SVG or fragments get wrapped. */
export function previewDocument(doc: CanvasDoc) {
  if (doc.page) return doc.page
  const code = doc.code.trim()
  if (/^<!doctype html|^<html/i.test(code)) return code
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh}</style></head><body>${code}</body></html>`
}
