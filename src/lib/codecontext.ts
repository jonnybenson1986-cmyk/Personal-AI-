// Which of a repo's files to show the AI for a request, and reading what it asks for next.
// Pure functions, unit tested; codeai.ts loads the files.

const extension = (path: string) => path.split("/").pop()!.match(/\.([^.]+)$/)?.[1].toLowerCase() ?? ""
export const lineAt = (text: string, at: number) => text.slice(0, at).split("\n").length

const IMPORT = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)(["'])(\.{1,2}\/[^"'\n]+)\1/g
const ENDINGS = ["", ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".json", ".css", ".vue", ".svelte", ".d.ts", "/index.ts", "/index.tsx", "/index.js", "/index.jsx"]

export function resolvePath(from: string, to: string) {
  const parts = from.split("/").slice(0, -1)
  for (const p of to.split("/")) {
    if (p === "..") {
      if (!parts.length) return undefined
      parts.pop()
    } else if (p !== "." && p !== "") parts.push(p)
  }
  return parts.join("/")
}

/** The repo files a source file imports by relative path. */
export function importsOf(path: string, text: string, paths: Set<string>) {
  const found: string[] = []
  const missing: { spec: string; line: number }[] = []
  if (!/^(m?[jt]sx?|cjs|vue|svelte)$/.test(extension(path))) return { found, missing }
  for (const m of text.matchAll(IMPORT)) {
    // Bundler queries ("./worker?url") name the same file.
    const target = resolvePath(path, m[2].split("?")[0])
    if (target === undefined) continue
    // TypeScript lets "./a.js" mean a.ts.
    const hit = [target, target.replace(/\.(m?)js(x?)$/, ".$1ts$2"), target.replace(/\.js$/, ".tsx")].flatMap((t) => ENDINGS.map((e) => t + e)).find((p) => paths.has(p))
    if (hit) found.push(hit)
    else missing.push({ spec: m[2], line: lineAt(text, m.index) })
  }
  return { found: [...new Set(found)], missing }
}

export interface ContextInput {
  request: string
  /** Every path in the working copy. */
  all: string[]
  open?: string
  changed: string[]
  /** Files the user added for the AI to always see. */
  pinned: string[]
}

const STOP = new Set("this that with from have make into when then them they what your page file files code change changes should would could please want need like more some also just only component function update create using".split(" "))
const words = (text: string) => text.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().match(/[a-z][a-z0-9]{2,}/g) ?? []
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
const CODE = /\.(m?[jt]sx?|cjs|vue|svelte|css|scss|html?|py|rb|go|rs|java|kt|swift|php|cs|c|h|cpp|sql|json|ya?ml|toml|md)$/i

/** Files worth showing, most important first: chosen ones, then ones the request names or hints at. */
export function rankFiles(q: ContextInput): string[] {
  const all = new Set(q.all)
  const named = q.all.filter((p) => q.request.includes(p) || new RegExp(`(^|[\\s\`'"(/])${escape(p.split("/").pop()!)}(?![\\w-])`).test(q.request))
  const asked = new Set(words(q.request).filter((w) => !STOP.has(w) && w.length > 3))
  const stem = (w: string) => w.replace(/(ing|ers?|es|s)$/, "")
  const stems = new Set([...asked].map(stem))
  const hinted = q.all
    .filter((p) => CODE.test(p) && !/(^|\/)(package-lock|yarn\.lock|pnpm-lock)/.test(p))
    .map((p) => {
      const base = words(p.split("/").pop()!.replace(/\.\w+$/, ""))
      const dirs = words(p.split("/").slice(0, -1).join(" "))
      return { p, score: base.filter((w) => stems.has(stem(w))).length * 3 + dirs.filter((w) => stems.has(stem(w))).length }
    })
    .filter((x) => x.score >= 3)
    .sort((a, b) => b.score - a.score || a.p.length - b.p.length)
    .slice(0, 8)
    .map((x) => x.p)
  const config = /\b(package|dependenc|install|script|build|librar|npm)/i.test(q.request) ? ["package.json"] : []
  return [...new Set([...q.pinned, ...(q.open ? [q.open] : []), ...named, ...q.changed, ...hinted, ...config])].filter((p) => all.has(p))
}

/** The repo files that a set of files import, so the AI sees what they rely on. */
export function relatedFiles(files: { path: string; text: string }[], all: string[]) {
  const paths = new Set(all)
  const have = new Set(files.map((f) => f.path))
  return [...new Set(files.flatMap((f) => importsOf(f.path, f.text, paths).found))].filter((p) => !have.has(p))
}

/** How the AI asks for files it wasn't given. */
export const NEED_RULE = "If you can't do this well without seeing other files, reply with only one line, `NEED: path/one.ts, path/two.ts` (up to 6 paths from the list), and you'll be given them."

/** The files a reply asks for, if it's a request for files rather than an answer. */
export function filesNeeded(reply: string, all: string[]) {
  const line = reply.match(/^[\s`*]*NEED:\s*(.+)$/im)?.[1]
  if (!line || /```[\w-]*[^\n]*\n[\s\S]{40,}```/.test(reply)) return []
  const paths = new Set(all)
  return [...new Set(line.split(/[,\s]+/).map((p) => p.replace(/^[`*"'./]+|[`*"',;]+$/g, "")))].filter((p) => paths.has(p)).slice(0, 6)
}
