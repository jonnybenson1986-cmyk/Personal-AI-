// Getting code ready for the sandbox: TypeScript and JSX turned into JavaScript, a page and its
// files put into one document, and loops watched so one that never ends can be stopped. Pure
// functions, unit tested. (It brings a parser and a transpiler, so load it only when it's needed.)
import { parse, parseExpression } from "@babel/parser"
import { transform, type Transform } from "sucrase"

/** A project's files: paths without a leading slash. Pictures and the like are data: addresses. */
export type Files = Record<string, string>

const extension = (path: string) => path.match(/\.([a-z0-9]+)$/i)?.[1].toLowerCase() ?? ""
export const isScript = (path: string) => /^(m?js|cjs|jsx|m?ts|cts|tsx)$/.test(extension(path)) && !/\.d\.[mc]?ts$/.test(path)
/** Syntax that has to go before a browser can run it. (JSX turns up in .js files too.) */
const syntaxOf = (path: string): Transform[] => (/ts$|tsx$/.test(extension(path)) ? (extension(path) === "tsx" ? ["typescript", "jsx"] : ["typescript"]) : ["jsx"])

const tidy = (path: string) => {
  const out: string[] = []
  for (const part of path.split("/")) {
    if (part === "..") out.pop()
    else if (part && part !== ".") out.push(part)
  }
  return out.join("/")
}
const folderOf = (path: string) => path.split("/").slice(0, -1).join("/")

const ENDINGS = ["", ".ts", ".tsx", ".js", ".jsx", ".mjs", ".json", "/index.ts", "/index.tsx", "/index.js", "/index.jsx"]
/** The project file meant by "./util" or "/src/main.tsx" in another file. */
export function fileFor(paths: { has(path: string): boolean }, from: string, spec: string): string | undefined {
  const base = tidy(spec.startsWith("/") ? spec : `${folderOf(from)}/${spec}`)
  // TypeScript projects name the .js that a .ts will become.
  const endings = /\.jsx?$/.test(base) ? ["", ...["ts", "tsx"].map((e) => `>${e}`)] : ENDINGS
  return endings.map((e) => (e[0] === ">" ? base.replace(/jsx?$/, e.slice(1)) : base + e)).find((p) => paths.has(p))
}

// ---- JavaScript and TypeScript run on their own

export interface Runnable {
  path: string
  code: string
  /** Written with import and export, which decides what a package gives it. */
  esm: boolean
}

export function toCommonJs(path: string, text: string): Runnable {
  const { code } = transform(text.replace(/^#!.*/, ""), { transforms: [...syntaxOf(path), "imports"], jsxRuntime: "automatic", production: true, preserveDynamicImport: false, filePath: path })
  return { path, code: code.replace(/\bimport\.meta\b/g, "__meta"), esm: /^\s*(import\b(?!\s*\()|export\b)/m.test(text) }
}

const REQUIRED = /\brequire\(\s*(['"])([^'"\n]+)\1\s*\)/g
/** Parts of Node that work without a machine underneath, as esm.sh has them. (worker.js does the rest.) */
const NODE = new Set(["assert", "assert/strict", "util", "events", "path", "path/posix", "buffer", "url", "os", "crypto", "stream", "querystring", "string_decoder", "zlib"])
const IN_WORKER = /^(node:)?(fs|fs\/promises|process|test|timers|timers\/promises|perf_hooks|http2?|https|net|tls|dns|dgram|child_process|cluster|worker_threads|readline|readline\/promises|inspector|repl|vm|vitest|prompt-sync)$|^(bun:test|@jest\/globals)$/

const PACKAGE = /^(@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*(\/[\w./-]+)?$/i

/** Where a package comes from, at the version the project asks for. */
export function packageUrl(name: string, versions: Record<string, string> = {}): string | undefined {
  const node = name.replace(/^node:/, "")
  if (NODE.has(node)) return `https://esm.sh/node/${node.split("/")[0]}.mjs`
  if (!PACKAGE.test(name)) return undefined
  const base = name.split("/").slice(0, name.startsWith("@") ? 2 : 1).join("/")
  const version = versions[base]?.trim()
  return `https://esm.sh/${base}${version && /^[\^~]?\d[\w.+-]*$/.test(version) ? `@${version}` : ""}${name.slice(base.length)}`
}

export function versionsIn(files: Files): Record<string, string> {
  try {
    const p = JSON.parse(files["package.json"] ?? "{}") as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> }
    return { ...p.devDependencies, ...p.dependencies }
  } catch {
    return {}
  }
}

/** The scripts a program is made of, starting from the one that's run, and the packages they use. */
export function program(files: Files, entry: string): { scripts: Runnable[]; packages: { name: string; url: string }[] } {
  const paths = new Set(Object.keys(files))
  const versions = versionsIn(files)
  const scripts = new Map<string, Runnable>()
  const packages = new Map<string, string>()
  const visit = (path: string) => {
    if (scripts.has(path) || !isScript(path)) return
    const s = toCommonJs(path, files[path])
    scripts.set(path, s)
    for (const [, , name] of s.code.matchAll(REQUIRED)) {
      if (/^[./]/.test(name)) {
        const next = fileFor(paths, path, name)
        if (next) visit(next)
      } else if (!IN_WORKER.test(name)) {
        const url = packageUrl(name, versions)
        if (url) packages.set(name, url)
      }
    }
  }
  visit(entry)
  if (/\bBuffer\b/.test([...scripts.values()].map((s) => s.code).join("\n"))) packages.set("buffer", packageUrl("buffer")!)
  return { scripts: [...scripts.values()], packages: [...packages].map(([name, url]) => ({ name, url })) }
}

// ---- pages

interface Node {
  type: string
  start: number
  end: number
}

const LOOPS = /^(While|DoWhile|For|ForIn|ForOf)Statement$/

/** Has every loop check in as it goes round, on the same lines, so a page that hangs can be stopped. Code that doesn't parse is left alone. */
export function watchLoops(code: string): string {
  if (!/\b(while|for)\b/.test(code)) return code
  let tree: unknown
  try {
    tree = parse(code, { sourceType: "unambiguous", allowReturnOutsideFunction: true, allowAwaitOutsideFunction: true, allowUndeclaredExports: true }).program
  } catch {
    return code
  }
  const add: { at: number; text: string }[] = []
  const walk = (n: unknown) => {
    if (Array.isArray(n)) return n.forEach(walk)
    if (!n || typeof n !== "object" || typeof (n as Node).type !== "string") return
    const { type, body } = n as Node & { body?: Node }
    if (LOOPS.test(type) && body) {
      if (body.type === "BlockStatement") add.push({ at: body.start + 1, text: "__going();" })
      else add.push({ at: body.start, text: "{__going();" }, { at: body.end, text: "}" })
    }
    for (const [k, v] of Object.entries(n)) if (k !== "loc" && typeof v === "object") walk(v)
  }
  walk(tree)
  // Where one ends as another starts, the end comes first.
  add.sort((a, b) => a.at - b.at || (a.text === "}" ? -1 : 1))
  let out = ""
  let from = 0
  for (const { at, text } of add) {
    out += code.slice(from, at) + text
    from = at
  }
  return out + code.slice(from)
}

const dataUrl = (type: string, text: string) => `data:${type};charset=utf-8,${encodeURIComponent(text)}`
const named = (path: string, code: string) => `${code}\n//# sourceURL=${path.replace(/[^\w./-]/g, "_")}`
const inScript = (code: string) => code.replace(/<\/(script)/gi, "<\\/$1").replace(/<!--/g, "<\\!--")
const isLocal = (url: string) => !/^([a-z][a-z\d+.-]*:|\/\/|#)/i.test(url)

/** Imports as they're written: from "x", import "x", import("x"). */
const IMPORTS = /(\bfrom\s*|\bimport\s*\(?\s*)(["'])([^"'\n]+)\2/g

/** One of the project's scripts as a browser module, saying which others it needs. */
function toModule(path: string, files: Files, versions: Record<string, string>): { code: string; needs: string[]; packages: Map<string, string> } {
  const needs: string[] = []
  const packages = new Map<string, string>()
  const text = files[path]
  const ext = extension(path)
  if (ext === "css") {
    const style = `const s = document.createElement("style"); s.textContent = ${JSON.stringify(withPictures(text, path, files))}; document.head.append(s);`
    return { code: `${style} export default ${/\.module\.css$/.test(path) ? "new Proxy({}, { get: (_, k) => k })" : "{}"}`, needs, packages }
  }
  if (ext === "json") return { code: `export default ${text}`, needs, packages }
  if (!isScript(path)) return { code: `export default ${JSON.stringify(text)}`, needs, packages }
  const { code } = transform(text, { transforms: syntaxOf(path), jsxRuntime: "automatic", production: true, filePath: path })
  return { code: linked(code, path, files, versions, needs, packages), needs, packages }
}

/** Points a module's imports at the names in the page's import map. */
function linked(code: string, path: string, files: Files, versions: Record<string, string>, needs: string[], packages: Map<string, string>) {
  const paths = new Set(Object.keys(files))
  return watchLoops(
    code
      .replace(IMPORTS, (whole, before: string, quote: string, name: string) => {
        if (/^[./]/.test(name)) {
          const file = fileFor(paths, path, name.replace(/\?.*$/, ""))
          if (!file) return whole
          needs.push(file)
          return `${before}${quote}~/${file}${quote}`
        }
        const url = isLocal(name) ? packageUrl(name, versions) : undefined
        if (url) packages.set(name, url)
        return whole
      })
      .replace(/\bimport\.meta\.env\b/g, '({ MODE: "production", DEV: false, PROD: true, BASE_URL: "/" })'),
  )
}

/** Pictures named in a stylesheet, put in it. */
const withPictures = (css: string, path: string, files: Files) =>
  css.replace(/url\(\s*(["']?)([^"')]+)\1\s*\)/g, (whole, _, url: string) => {
    const file = isLocal(url) ? files[fileFor({ has: (p) => p in files }, path, url) ?? ""] : undefined
    return file ? `url("${/^data:/.test(file) ? file : dataUrl("image/svg+xml", file)}")` : whole
  })

const attributeOf = (tag: string, name: string) => tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"))?.slice(1).find((v) => v !== undefined)

export interface Page {
  html: string
  /** Files the page asks for that aren't there. */
  missing: string[]
}

/** A page with its own scripts, styles and pictures inside it, so it can open without a server. `first` is HTML to run before anything else. */
export function bundlePage(files: Files, entry: string, first = ""): Page {
  const versions = versionsIn(files)
  const missing = new Set<string>()
  const map: Record<string, string> = {}
  const done = new Set<string>()
  const include = (path: string) => {
    if (done.has(path)) return
    done.add(path)
    const m = toModule(path, files, versions)
    map[`~/${path}`] = dataUrl("text/javascript", named(path, m.code))
    for (const [name, url] of m.packages) map[name] ??= url
    m.needs.forEach(include)
  }
  const find = (url: string) => {
    const file = fileFor({ has: (p) => p in files }, entry, url.replace(/[?#].*$/, ""))
    if (!file) missing.add(url)
    return file
  }

  let scripts = 0
  let html = files[entry]
    .replace(/(<script\b[^>]*>)([\s\S]*?)<\/script\s*>/gi, (whole, tag: string, body: string) => {
      const type = attributeOf(tag, "type")?.toLowerCase()
      const src = attributeOf(tag, "src")
      if (type === "importmap") {
        try {
          for (const [k, v] of Object.entries((JSON.parse(body) as { imports?: Record<string, string> }).imports ?? {})) {
            const file = isLocal(v) ? find(v) : undefined
            if (file) include(file)
            map[k] = file ? map[`~/${file}`] : v
          }
        } catch {
          // Left out: it wouldn't have worked anyway.
        }
        return ""
      }
      if (src === undefined) {
        const name = `${entry} (script ${++scripts})`
        if (type === "module") {
          const needs: string[] = []
          const packages = new Map<string, string>()
          const code = linked(body, entry, files, versions, needs, packages)
          for (const [k, url] of packages) map[k] ??= url
          needs.forEach(include)
          return `${tag}${inScript(named(name, code))}</script>`
        }
        // Data and templates aren't code. Babel's are, but it turns them into that itself.
        return !type || /javascript/.test(type) ? `${tag}${inScript(named(name, watchLoops(body)))}</script>` : whole
      }
      const file = isLocal(src) ? find(src) : undefined
      if (!file) return whole
      if (type === "module" || (!/^(js|cjs)$/.test(extension(file)) && type !== "text/babel")) {
        include(file)
        return `<script type="module">import "~/${file}"</script>`
      }
      return tag.replace(/\ssrc\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/i, () => ` src="${dataUrl("text/javascript", named(file, type === "text/babel" ? files[file] : watchLoops(files[file])))}"`) + "</script>"
    })
    .replace(/<link\b[^>]*>/gi, (tag) => {
      const href = attributeOf(tag, "href")
      if (!href || !isLocal(href) || !/\brel\s*=\s*["']?[^"'>]*\bstylesheet\b/i.test(tag)) return /\brel\s*=\s*["']?(modulepreload|preload|manifest)/i.test(tag) && href && isLocal(href) ? "" : tag
      const file = find(href)
      const media = attributeOf(tag, "media")
      return file ? `<style${media ? ` media="${media.replace(/"/g, "&quot;")}"` : ""}>${withPictures(files[file], file, files).replace(/<\/(style)/gi, "<\\/$1")}</style>` : tag
    })
    .replace(/(<(?:img|source|video|audio|image|input)\b[^>]*?\s(?:src|poster|href)\s*=\s*)(["'])([^"']+)\2/gi, (whole, before: string, quote: string, url: string) => {
      const file = isLocal(url) ? find(url) : undefined
      if (!file) return whole
      const data = /^data:/.test(files[file]) ? files[file] : dataUrl(extension(file) === "svg" ? "image/svg+xml" : "application/octet-stream", files[file])
      return `${before}${quote}${data.replace(/'/g, "%27")}${quote}`
    })

  const start = `${first}${Object.keys(map).length ? `<script type="importmap">${inScript(JSON.stringify({ imports: map }))}</script>` : ""}`
  // After the doctype, which has to come first.
  const at = html.match(/^\s*<!doctype[^>]*>/i)?.[0].length ?? 0
  html = html.slice(0, at) + start + html.slice(at)
  return { html, missing: [...missing] }
}

/** The body of a function that does what a check says, giving its value when it's just something to look at. */
export function asFunction(test: string): string {
  try {
    parseExpression(test.trim().replace(/;$/, ""), { plugins: ["topLevelAwait"] })
    return `return (${test.trim().replace(/;$/, "")}\n)`
  } catch {
    return test
  }
}
