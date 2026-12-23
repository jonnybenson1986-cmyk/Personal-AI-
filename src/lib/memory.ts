// What agents remember between tasks: short notes (kept by an agent, or written by the user)
// and the outcomes of recent tasks. Pure functions, unit tested; agency.ts stores them.

export interface Note {
  id: string
  text: string
  /** The task it came from, or "you". */
  from: string
  at: number
}

interface PastTask {
  task: string
  status: string
  at: number
  steps: { kind?: string; text: string }[]
}

export const MAX_NOTES = 60
const NOTE_CHARS = 300
const RECENT_TASKS = 4
const BLOCK_CHARS = 6_000

const same = (a: string, b: string) => a.toLowerCase().replace(/\W+/g, " ").trim() === b.toLowerCase().replace(/\W+/g, " ").trim()

/** Adds a note, newest first; one already there isn't repeated, and the oldest go when it's full. */
export function addNote(notes: Note[], text: string, from: string, at = Date.now()): Note[] {
  const clean = text.replace(/\s+/g, " ").trim().slice(0, NOTE_CHARS)
  if (!clean || notes.some((n) => same(n.text, clean))) return notes
  return [{ id: crypto.randomUUID(), text: clean, from, at }, ...notes].slice(0, MAX_NOTES)
}

/** Adds a run's notes. The server sends the whole list each time, so known ones change nothing. */
export const mergeNotes = (notes: Note[], texts: string[], from: string) => texts.reduce((list, t) => addNote(list, t, from), notes)

/** The Summary part of a report, or its start. */
export function summaryOf(report: string) {
  const part = report.match(/##\s*Summary\s*\n([\s\S]*?)(?=\n##\s|$)/i)?.[1] ?? report
  return part.replace(/\s+/g, " ").trim().slice(0, 400)
}

const NOTES_CHARS = 3_000
const topic = (text: string) => new Set(text.toLowerCase().match(/[a-z0-9]{4,}/g) ?? [])

/** The notes to give the assistant with a message: all of them when there are few, else ones about the same thing first. */
export function notesFor(notes: Note[], message: string): string[] {
  const about = topic(message)
  const shared = (n: Note) => [...topic(n.text)].filter((w) => about.has(w)).length
  let left = NOTES_CHARS
  return [...notes].sort((a, b) => shared(b) - shared(a) || b.at - a.at).flatMap((n) => ((left -= n.text.length) >= 0 ? [n.text] : []))
}

/** What's remembered, as part of a new task; undefined when there's nothing. */
export function memoryBlock(notes: Note[], tasks: PastTask[], task: string): string | undefined {
  const words = new Set(task.toLowerCase().match(/[a-z0-9]{4,}/g) ?? [])
  const relevance = (text: string) => (text.toLowerCase().match(/[a-z0-9]{4,}/g) ?? []).filter((w) => words.has(w)).length
  // Notes about this task's subject first, then the newest.
  const sorted = [...notes].sort((a, b) => relevance(b.text) - relevance(a.text) || b.at - a.at)
  const lines: string[] = []
  let size = 0
  const add = (line: string) => {
    if (size + line.length > BLOCK_CHARS) return
    size += line.length
    lines.push(line)
  }
  for (const n of sorted) add(`- ${n.text}`)
  const past = tasks
    .filter((t) => t.status === "done")
    .slice(0, RECENT_TASKS)
    .flatMap((t) => {
      const last = t.steps.filter((s) => (s.kind ?? "work") === "work" && s.text).at(-1)
      return last ? [`- "${t.task.replace(/\s+/g, " ").slice(0, 120)}" → ${summaryOf(last.text)}`] : []
    })
  const kept = lines.length
  past.forEach(add)
  if (!lines.length) return undefined
  return [
    "Background from earlier tasks. Use it only where it helps with this one; the task itself comes first.",
    kept ? `Notes:\n${lines.slice(0, kept).join("\n")}` : "",
    lines.length > kept ? `Recent work:\n${lines.slice(kept).join("\n")}` : "",
  ]
    .filter(Boolean)
    .join("\n\n")
}
