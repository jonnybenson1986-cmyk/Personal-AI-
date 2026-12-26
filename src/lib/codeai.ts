// The Code workspace's AI: sees the repo's file list and the files that matter for the
// request, and answers with complete files that can be applied to the working copy.
//
// One request can take a few rounds: the AI may ask for more files, run out of room and need
// to continue, or write something that doesn't parse, which goes back to it with the problem.
// Each round is saved on the turn, so a request can carry on after the app was closed.
import { GROUNDING } from "../../netlify/shared/team.ts"
import { type FileChange, parseFileChanges } from "./changes"
import { filesNeeded, NEED_RULE, rankFiles, relatedFiles } from "./codecontext"
import { type ChatMessage, inputBudget } from "./history"
import { errorMessage, isAbort, resumeChat, streamChat, windowOf } from "./providers"
import { loadBrief, specialistFor } from "./roster"
import { triage } from "./router"
import { specialistRules } from "./specialists"
import { settings } from "./store"
import { EDIT_FORMAT } from "./tools"
import type { StreamEvents, StreamResult } from "./types"
import type { Problem } from "./verify"
import { type CodeTurn, readFile, update, workingFiles, writeFile, ws } from "./workspace"

/** Limits on rounds, so a model that can't get there stops asking. */
const MAX_READS = 2
const MAX_FIXES = 2
const MAX_CONTINUES = 2
const MAX_FILE_CHARS = 120_000
let controller: AbortController | undefined

export const aiBusy = () => ws.chat.some((t) => t.status === "streaming")

export function stopAI() {
  controller?.abort()
}

export function togglePin(path: string) {
  update((s) => {
    const list = s.pinned ?? []
    s.pinned = list.includes(path) ? list.filter((p) => p !== path) : [...list, path].slice(-12)
  })
}

/** Reads files into the space there is, whole or not at all: half a file gets edited badly. */
async function load(paths: string[], room: number, out: { path: string; text: string }[] = []) {
  let used = out.reduce((n, f) => n + f.text.length, 0)
  for (const path of paths) {
    if (out.some((f) => f.path === path)) continue
    const text = await readFile(path).catch(() => undefined)
    if (text === undefined || text.length > MAX_FILE_CHARS || used + text.length > room || text.includes("\u0000")) continue
    used += text.length
    out.push({ path, text })
  }
  return out
}

/** Characters of files that fit the chosen model. */
const room = () => Math.floor(inputBudget(windowOf(settings.models[0], "deep")) * 3)

/** The files to show the AI: chosen, open, changed, named or likely ones, then what those import. */
async function contextFiles(request: string) {
  const all = workingFiles()
  const files = await load(rankFiles({ request, all, open: ws.open, changed: Object.keys(ws.changes), pinned: ws.pinned ?? [] }), room())
  return load(relatedFiles(files, all).slice(0, 12), Math.min(room(), files.reduce((n, f) => n + f.text.length, 0) + 60_000), files)
}

function system() {
  const t = ws.target!
  const theirs = settings.system.trim()
  return `# Role
You are a senior software engineer working in the GitHub repository ${t.owner}/${t.repo} on branch ${ws.branch}, in the Code workspace of Jonny's AI project.

# What you have
The list of files in the repo, and the contents of the ones most likely to matter. ${NEED_RULE} Never guess at a file's contents.

# How to work
- Read the request against the code before you write anything. For a bug, find the cause first, and say what it was. For a change that touches several files, work out which, and keep them consistent.
- Make the smallest change that does the whole job. Follow the style, structure and libraries the project already uses, and leave unrelated code alone.
- Handle errors and edge cases the way the code around it does. Never put keys or passwords in code.
- Use only functions, options and packages that the code shows or that you're certain exist. A new package also goes in package.json, and say so.
${GROUNDING}

# Answer
- ${EDIT_FORMAT}
- To delete or rename a file, say so in words; the user does that in the terminal.
- Keep explanations short. If nothing needs changing, just answer the question.
- You can't run code or tests here, so don't say you have. If something is worth testing by hand, say what.
- Your files are checked for syntax errors, missing imports and left-out code before they're applied, and problems come back to you.${theirs ? `\n\n# The user's own instructions\n${theirs}` : ""}`
}

const fileBlock = (f: { path: string; text: string }) => `<file path="${f.path}">\n${f.text}\n</file>`

/** Everything sent for a turn: the repo, earlier requests, this one, and its rounds so far. */
async function messagesFor(turn: CodeTurn): Promise<ChatMessage[]> {
  const files = await contextFiles(turn.text)
  const list = workingFiles()
  edit(turn.id, (t) => (t.read = files.map((f) => f.path)))
  const context = [
    `Files in the repo (${list.length}):\n${list.slice(0, 600).join("\n")}${list.length > 600 ? "\n…" : ""}`,
    ...files.map(fileBlock),
    ws.open ? `The file open in the editor is ${ws.open}.` : "",
  ]
    .filter(Boolean)
    .join("\n\n")
  // Earlier exchanges without their file context, to keep the request small.
  const history = ws.chat
    .slice(0, ws.chat.findIndex((t) => t.id === turn.id))
    .filter((t) => t.status === "done" && t.reply)
    .slice(-6)
    .flatMap((t): ChatMessage[] => [
      { role: "user", content: t.text },
      { role: "assistant", content: t.reply },
    ])
  const rules = turn.specialist && (await loadBrief(turn.specialist.slug).then((brief) => specialistRules(turn.specialist!, brief), () => ""))
  const messages: ChatMessage[] = [{ role: "system", content: [system(), rules].filter(Boolean).join("\n\n") }, ...history, { role: "user", content: `${context}\n\n${turn.text}` }]
  for (const r of turn.rounds ?? []) {
    const extra = r.files?.length ? await load(r.files, room()) : []
    messages.push({ role: "assistant", content: r.reply }, { role: "user", content: [r.ask, ...extra.map(fileBlock)].join("\n\n") })
  }
  return messages
}

export async function askAI(request: string) {
  if (aiBusy()) return
  const id = crypto.randomUUID()
  update((s) => {
    s.chat.push({ id, text: request, reply: "", status: "streaming" })
  })
  const current = ws.chat.findLast((t) => t.id !== id && t.specialist)?.specialist?.slug
  const expert = await specialistFor(request, "code", { auto: settings.specialists !== false, current })
  if (expert) edit(id, (t) => (t.specialist = expert.who))
  await drive(id)
}

const find = (id: string) => ws.chat.find((x) => x.id === id)
const edit = (id: string, fn: (t: CodeTurn) => void) =>
  update((s) => {
    const t = s.chat.find((x) => x.id === id)
    if (t) fn(t)
  })

type Start = (events: StreamEvents, signal: AbortSignal) => Promise<StreamResult>

/** The next answer for a turn. With `more`, it carries on from a reply that was cut off. */
const answer =
  (id: string, more = false): Start =>
  async (events, signal) => {
    const turn = find(id)!
    const messages = await messagesFor(turn)
    if (more) messages.push({ role: "assistant", content: turn.reply }, { role: "user", content: "You were cut off. Continue from exactly where you stopped, even mid-line. Don't repeat anything, and don't open a new code block if you were inside one." })
    signal.throwIfAborted()
    // Judged by what was asked, not by the code that goes with it.
    const level = triage({ text: turn.text, repo: true }).level === "deep" ? "deep" : "normal"
    return streamChat({ messages, model: settings.models[0], level, credentials: settings, signal, events, job: { started: (job) => edit(id, (t) => (t.job = job)) } })
  }

/** Runs a turn's rounds until there's an answer that holds up, or the limits are reached. */
async function drive(id: string, first?: Start) {
  controller = new AbortController()
  const { signal } = controller
  const events: StreamEvents = { text: (d) => edit(id, (t) => (t.reply += d)), thinking: () => {}, servedBy: () => {} }
  let start: Start | undefined = first ?? answer(id)
  try {
    while (start) {
      let result: StreamResult
      try {
        result = await start(events, signal)
      } catch (e) {
        // A fix that couldn't be made leaves the version before it, which is still useful.
        const last = find(id)?.rounds?.at(-1)
        if (isAbort(e) || last?.kind !== "fix") throw e
        edit(id, (t) => {
          t.reply = t.rounds!.pop()!.reply
          t.job = undefined
          t.error = `The automatic fix didn't work: ${errorMessage(e)}`
        })
        break
      }
      edit(id, (t) => (t.job = undefined))
      start = await next(id, result)
    }
    edit(id, (t) => (t.status = "done"))
  } catch (e) {
    edit(id, (t) => {
      t.job = undefined
      if (isAbort(e)) t.status = "stopped"
      else {
        t.status = "error"
        t.error = errorMessage(e)
      }
    })
  }
}

/** Looks at a finished reply and decides whether another round is needed. */
async function next(id: string, result: StreamResult): Promise<Start | undefined> {
  const turn = find(id)
  if (!turn) return undefined
  const rounds = turn.rounds ?? []
  const count = (kind: string) => rounds.filter((r) => r.kind === kind).length
  const again = (round: NonNullable<CodeTurn["rounds"]>[number]) => {
    edit(id, (t) => {
      t.rounds = [...(t.rounds ?? []), round]
      t.reply = ""
      t.kept = undefined
    })
    return answer(id)
  }

  const needed = filesNeeded(turn.reply, workingFiles())
  if (needed.length && count("read") < MAX_READS) return again({ kind: "read", reply: turn.reply, ask: "Here are the files you asked for.", files: needed, note: `Opened ${needed.join(", ")}` })

  if (result.notice && /length limit|connection ended/.test(result.notice) && (turn.continued ?? 0) < MAX_CONTINUES) {
    edit(id, (t) => {
      t.continued = (t.continued ?? 0) + 1
      t.kept = t.reply
    })
    return answer(id, true)
  }
  if (result.notice) edit(id, (t) => (t.error = result.notice))

  const files = turnFiles(find(id)!)
  if (!files.length) return undefined
  const problems = await check(files)
  edit(id, (t) => (t.problems = problems))
  const errors = problems.filter((p) => !p.warning)
  if (!errors.length || settings.codeAutoFix === false || count("fix") >= MAX_FIXES) return undefined
  const { describeProblem } = await import("./verify")
  return again({
    kind: "fix",
    reply: turn.reply,
    ask: `Your files were checked before being applied, and there are problems:\n${errors
      .slice(0, 12)
      .map((p) => `- ${describeProblem(p)}`)
      .join("\n")}\n\nReply with corrected, complete versions of only the files that need to change, in the same format.`,
    note: `Found ${errors.length} problem${errors.length === 1 ? "" : "s"}, asked for a fix`,
  })
}

/** Every file a turn wrote, over all its rounds; a later version of a file replaces an earlier one. */
export function turnFiles(turn: Pick<CodeTurn, "reply" | "rounds">): FileChange[] {
  const all = [...(turn.rounds ?? []).map((r) => r.reply), turn.reply].flatMap(parseFileChanges)
  return [...new Map(all.map((f) => [f.path, f])).values()]
}

async function check(files: FileChange[]): Promise<Problem[]> {
  const { checkFiles } = await import("./verify")
  const before = new Map(await Promise.all(files.map(async (f) => [f.path, await readFile(f.path).catch(() => undefined)] as const)))
  return checkFiles(files, { before: (p) => before.get(p), paths: ws.truncated ? undefined : new Set(workingFiles()) })
}

/** After a reload: picks up a reply still running on the server; one that ran in the app is over. */
let resumed = false
export function resumeCodeAI() {
  if (resumed) return
  resumed = true
  for (const t of ws.chat) {
    if (t.status !== "streaming") continue
    if (!t.job) {
      edit(t.id, (x) => (x.status = "stopped"))
      continue
    }
    const { id, job } = t
    // The server sends its part from the start; anything before a "continue" is kept.
    void drive(id, (events, signal) => resumeChat(job, settings, events, signal, () => edit(id, (x) => (x.reply = x.kept ?? ""))))
  }
}

/** Writes a turn's files (all, or the ones chosen) into the working copy; returns their paths. */
export async function applyReply(turnId: string, only?: string[]) {
  const turn = find(turnId)
  if (!turn) return []
  const files = turnFiles(turn).filter((f) => !only || only.includes(f.path))
  // What was there before, so applying can be undone.
  const undo = files.map((f) => ({ path: f.path, had: f.path in ws.changes, content: ws.changes[f.path] ?? null }))
  for (const f of files) await writeFile(f.path, f.content)
  update((s) => {
    const t = s.chat.find((x) => x.id === turnId)
    if (t) {
      t.applied = true
      t.undo = undo
    }
    if (files[0]) s.open = files[0].path
  })
  return files.map((f) => f.path)
}

/** Puts the working copy back to how it was before a turn's files were applied. */
export function undoApply(turnId: string) {
  update((s) => {
    const t = s.chat.find((x) => x.id === turnId)
    if (!t?.undo) return
    for (const u of t.undo) {
      if (u.had) s.changes[u.path] = u.content
      else delete s.changes[u.path]
      if (s.open === u.path && !(u.path in s.files) && !(u.path in s.changes)) s.open = undefined
    }
    t.applied = false
    t.undo = undefined
  })
}

/** Checks the files being edited (yours included), for the editor's Check button. */
export const checkWorkingCopy = () =>
  check(Object.entries(ws.changes).flatMap(([path, content]) => (content === null ? [] : [{ path, content }])))

export function clearChat() {
  update((s) => {
    s.chat = []
  })
}

