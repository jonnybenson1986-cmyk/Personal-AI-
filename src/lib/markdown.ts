import DOMPurify from "dompurify"
import hljs from "highlight.js/lib/common"
import { Marked } from "marked"
import { pathFromInfo } from "./changes"

const marked = new Marked({
  gfm: true,
  breaks: false,
  renderer: {
    code({ text, lang }) {
      // The info string can carry a file path ("ts path=src/app.ts"); the language is its first word.
      const info = lang ?? ""
      const path = pathFromInfo(info)
      const first = info.split(/\s+/)[0].split(":")[0]
      const fromPath = path?.match(/\.(\w+)$/)?.[1]
      const language = [first, fromPath].find((l) => l && hljs.getLanguage(l))
      const html = language ? hljs.highlight(text, { language }).value : hljs.highlightAuto(text).value
      const label = escapeHtml(path ?? first.replace(/[^\w+#.-]/g, "") ?? "")
      const langAttr = escapeHtml(language ?? fromPath ?? "")
      const button = (action: string, name: string) => `<button type="button" class="code-action" data-action="${action}">${name}</button>`
      const preview = canPreview(language ?? fromPath ?? "", text) ? button("preview", "Preview") : canRun(language ?? fromPath ?? "") ? button("run", "Run") : ""
      return `<div class="code" data-lang="${langAttr}" data-path="${escapeHtml(path ?? "")}"><div class="code-bar"><span>${label || "code"}</span><span class="code-actions">${preview}<button type="button" class="code-action" data-action="download">Download</button><button type="button" class="code-action" data-action="copy">Copy</button></span></div><pre><code class="hljs">${html}</code></pre></div>`
    },
    // Shown as a link, not loaded (see LOADS).
    image({ href, title, text }) {
      if (/^data:image\//i.test(href)) return `<img src="${escapeHtml(href)}" alt="${escapeHtml(text)}">`
      return `<a href="${escapeHtml(href)}">🖼 ${escapeHtml(text || title || "Picture")}</a>`
    },
    link({ href, text }) {
      return `<a href="${href}" target="_blank" rel="noopener noreferrer">${text}</a>`
    },
  },
})

/**
 * Attributes that make a browser fetch something. In a reply nothing may load by itself: a page
 * the AI read could have it write a picture's address with private text in it, and showing the
 * reply would send that off. Links are fine, since they wait for a click.
 */
const LOADS = ["src", "srcset", "poster", "background", "href", "ping"]

DOMPurify.addHook("afterSanitizeAttributes", (node) => {
  if (node.tagName === "A") {
    node.setAttribute("target", "_blank")
    node.setAttribute("rel", "noopener noreferrer")
    node.removeAttribute("ping")
    return
  }
  for (const name of LOADS) if (!/^\s*data:image\//i.test(node.getAttribute(name) ?? "data:image/")) node.removeAttribute(name)
})

function escapeHtml(text: string) {
  return text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!)
}

/** HTML and SVG can run in the canvas preview. */
export function canPreview(lang: string, code: string) {
  return /^(html|svg|xml)$/i.test(lang) || /^\s*(<!doctype html|<html|<svg)/i.test(code)
}

/** Programs that can run in the sandbox. */
export const canRun = (lang: string) => /^(python|py|javascript|js|mjs|typescript|ts)$/i.test(lang)

const EXTENSIONS: Record<string, string> = {
  javascript: "js", js: "js", typescript: "ts", ts: "ts", tsx: "tsx", jsx: "jsx", python: "py", py: "py", html: "html", css: "css",
  json: "json", markdown: "md", md: "md", bash: "sh", sh: "sh", shell: "sh", svg: "svg", xml: "xml", yaml: "yml", yml: "yml",
  sql: "sql", go: "go", rust: "rs", java: "java", kotlin: "kt", swift: "swift", c: "c", cpp: "cpp", csharp: "cs", cs: "cs",
  php: "php", ruby: "rb", rb: "rb", toml: "toml",
}

export function fileExtension(lang: string) {
  return EXTENSIONS[lang.toLowerCase()] ?? "txt"
}

export function renderMarkdown(text: string) {
  return DOMPurify.sanitize(marked.parse(text, { async: false }), { USE_PROFILES: { html: true }, ADD_ATTR: ["target"], FORBID_TAGS: ["style", "form"], FORBID_ATTR: ["style"] })
}
