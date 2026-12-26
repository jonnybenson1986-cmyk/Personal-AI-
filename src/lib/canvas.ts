import { createSignal } from "solid-js"
import { isIOS, standalone } from "./install"

export interface CanvasDoc {
  title: string
  lang: string
  code: string
  /** Opened to be run, rather than just looked at. */
  run?: boolean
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

/** The preview document with error reporting added. It's one line, so line numbers stay right. */
export function watchedDocument(doc: CanvasDoc) {
  const html = previewDocument(doc)
  // After the doctype, which has to come first.
  const at = html.match(/^\s*<!doctype[^>]*>/i)?.[0].length ?? 0
  return html.slice(0, at) + REPORTER + html.slice(at)
}

/**
 * A page for opening a preview in its own tab. The code still runs in a sandboxed frame: a tab
 * opened straight on it would count as this site, and could read the keys saved here.
 */
export function standalonePage(doc: CanvasDoc) {
  const attr = (t: string) => t.replace(/&/g, "&amp;").replace(/"/g, "&quot;")
  const title = doc.title.replace(/[<>&]/g, " ")
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>html,body,iframe{margin:0;width:100%;height:100%;border:0;display:block}</style></head><body><iframe title="Preview" sandbox="allow-scripts allow-forms allow-modals allow-popups" srcdoc="${attr(previewDocument(doc))}"></iframe></body></html>`
}

/** A full HTML document for the sandboxed preview; bare SVG or fragments get wrapped. */
export function previewDocument(doc: CanvasDoc) {
  const code = doc.code.trim()
  if (/^<!doctype html|^<html/i.test(code)) return code
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh}</style></head><body>${code}</body></html>`
}
