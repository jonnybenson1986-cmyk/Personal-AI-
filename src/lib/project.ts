// The files of a project being built in a chat. They aren't kept as a copy of their own: each
// reply records what it wrote, and the project is what those add up to. So editing a message or
// asking again takes the files back with it. Pure, unit tested.
import { cleanPath, parseFileChanges } from "./changes.ts"
import { diffStats, unifiedDiff } from "./diff.ts"
import { pickReply } from "./history.ts"
import type { ModelRef, Reply, Turn } from "./types"

export type ProjectFiles = Record<string, string>

export interface FileEdit {
  path: string
  /** The whole file as it now is; left out when it was removed. */
  content?: string
  /** As it was in the connected repo, for a file that came from there. */
  base?: string
}

const MOST_FILES = 300
const MOST_FILE = 400_000
const MOST_TOTAL = 3_000_000

/** What a reply did to the project: files it wrote with its tools, or gave whole in labelled code blocks. */
export function editsIn(reply: Pick<Reply, "text" | "files">): FileEdit[] {
  const written = reply.files ?? []
  const paths = new Set(written.map((f) => f.path))
  // One it wrote and then quoted from isn't the whole file.
  return [...written, ...(written.length ? [] : parseFileChanges(reply.text).filter((f) => !paths.has(f.path)))]
}

export function apply(files: ProjectFiles, edits: FileEdit[]): ProjectFiles {
  const next = { ...files }
  for (const e of edits) {
    if (e.content === undefined) delete next[e.path]
    else next[e.path] = e.content
  }
  return next
}

/** The project as it stood after these turns. */
export const projectAfter = (turns: Turn[], model: ModelRef): ProjectFiles =>
  turns.reduce((files, t) => {
    const reply = pickReply(t, model)
    return reply ? apply(files, editsIn(reply)) : files
  }, {} as ProjectFiles)

/** Tells one state of a project from another. */
export function stateOf(files: ProjectFiles): string {
  let h = 5381
  for (const p of Object.keys(files).sort()) for (const c of `${p}\0${files[p]}\0`) h = (h * 33 + c.codePointAt(0)!) | 0
  return (h >>> 0).toString(36)
}

/** Adds newer edits to a reply's, keeping one entry for each file. */
export function together(edits: FileEdit[], more: FileEdit[]): FileEdit[] {
  const all = new Map(edits.map((e) => [e.path, e]))
  for (const e of more) {
    const base = all.get(e.path)?.base ?? e.base
    all.set(e.path, { path: e.path, ...(e.content === undefined ? {} : { content: e.content }), ...(base === undefined ? {} : { base }) })
  }
  return [...all.values()]
}

const withEnd = (text: string) => (text === "" || text.endsWith("\n") ? text : `${text}\n`)

/** Checks files the AI wants to write. */
export function toEdits(files: ProjectFiles, wanted: { path: string; content: string }[], remove: string[] = []): { edits: FileEdit[] } | { problem: string } {
  const edits: FileEdit[] = []
  for (const w of wanted) {
    const path = cleanPath(w.path)
    if (!path) return { problem: `"${w.path}" isn't a path in the project. Use something like src/app.js` }
    if (w.content.length > MOST_FILE) return { problem: `${path} is too long. Split it into smaller files` }
    edits.push({ path, content: withEnd(w.content.replace(/\r\n/g, "\n")) })
  }
  for (const r of remove) {
    const path = cleanPath(r)
    if (path && files[path] !== undefined) edits.push({ path })
  }
  if (!edits.length) return { problem: "there were no files to write" }
  const after = apply(files, edits)
  if (Object.keys(after).length > MOST_FILES) return { problem: `a project here can have ${MOST_FILES} files at most` }
  if (Object.values(after).reduce((n, t) => n + t.length, 0) > MOST_TOTAL) return { problem: "the project is too big for a chat" }
  return { edits }
}

/** Swaps one part of a file for another. It has to be clear which part is meant. */
export function swap(text: string, find: string, replace: string, all = false): { text: string } | { problem: string } | { done: true } {
  const from = find.replace(/\r\n/g, "\n")
  const to = replace.replace(/\r\n/g, "\n")
  if (!from) return { problem: "find was empty" }
  const times = text.split(from).length - 1
  if (times === 1 || (times > 1 && all)) return { text: text.split(from).join(to) }
  if (times > 1) return { problem: `that appears ${times} times. Include more of the lines around it, or set all to true` }
  // The same but for spaces at the ends of lines, or how far in the whole part is.
  const lines = text.split("\n")
  const want = from.replace(/\n$/, "").split("\n")
  const loose = (l: string) => l.trim()
  const at = lines.flatMap((_, i) => (want.every((w, k) => lines[i + k] !== undefined && loose(lines[i + k]) === loose(w)) ? [i] : []))
  if (at.length === 1 && want.some((w) => w.trim())) {
    const own = lines[at[0]].match(/^\s*/)![0]
    const given = want[0].match(/^\s*/)![0]
    const shifted = to.replace(/\n$/, "").split("\n").map((l) => (l.trim() && l.startsWith(given) ? own + l.slice(given.length) : l))
    return { text: [...lines.slice(0, at[0]), ...shifted, ...lines.slice(at[0] + want.length)].join("\n") }
  }
  // Asked again after the app was closed partway: it's been done.
  if (to.trim() && text.includes(to)) return { done: true }
  return { problem: "that text isn't in the file. Read the file first, then copy the part to change exactly" }
}

export interface FileChanged {
  path: string
  before?: string
  after?: string
  added: number
  removed: number
}

/** What a reply changed, against the project as it was before it. */
export function changed(before: ProjectFiles, edits: FileEdit[]): FileChanged[] {
  return edits
    .map((e) => {
      const old = before[e.path] ?? e.base
      return { path: e.path, before: old, after: e.content, ...diffStats(old, e.content) }
    })
    .filter((c) => c.before !== c.after)
    .sort((a, b) => a.path.localeCompare(b.path))
}

/** The changes as a patch that `git apply` takes. */
export const patchOf = (changes: FileChanged[]) =>
  changes
    .map((c) => unifiedDiff(c.path, c.before === undefined ? undefined : withEnd(c.before), c.after).replace(/\n(new|deleted) file\n/, "\n$1 file mode 100644\n"))
    .filter(Boolean)
    .join("\n") + "\n"

/** What to call the project's folder or ZIP. */
export function projectName(files: ProjectFiles, title: string) {
  let name = title
  try {
    name = (JSON.parse(files["package.json"] ?? "{}") as { name?: string }).name || title
  } catch {
    // The title will do.
  }
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 50).replace(/-+$/, "")
  return slug || "project"
}

/** The page to open first, if the project has one. */
export function firstPage(files: ProjectFiles): string | undefined {
  const pages = Object.keys(files).filter((p) => /\.html?$/i.test(p))
  const depth = (p: string) => p.split("/").length
  return pages.sort((a, b) => Number(!/(^|\/)index\.html?$/i.test(a)) - Number(!/(^|\/)index\.html?$/i.test(b)) || depth(a) - depth(b) || a.localeCompare(b))[0]
}

/** The project as the AI is shown it: whole while it's small, otherwise what's there. */
export function projectForPrompt(files: ProjectFiles, room: number): string | undefined {
  const paths = Object.keys(files).sort()
  if (!paths.length) return undefined
  let left = room
  const whole = new Set<string>()
  for (const p of [...paths].sort((a, b) => files[a].length - files[b].length)) {
    if (/(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml)$/.test(p) || (left -= files[p].length + 40) < 0) continue
    whole.add(p)
  }
  return paths.map((p) => (whole.has(p) ? `<file path="${p}">\n${files[p].trimEnd()}\n</file>` : `${p} (${files[p].length} characters: open it with read_project_file)`)).join("\n")
}
