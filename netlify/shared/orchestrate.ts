// Runs a team of agents through a task: plan → work → check. Agents can look things up with
// a few tools while they work, and one round of fixes follows a failed check. Shared by the
// background job (jobs.ts) and the app (which runs teams itself when the server can't), so
// it's given the way to call a model and to save progress. Unit tested.
//
// Every loop here has a limit: free models are slow and rationed, and some never stop asking.
import { checkMessages, fitText, PLAN_SHAPE, planMessages, planText, readVerdict, type StepKind, type Team, teamMessages, teamSteps, VERDICT_SHAPE, verdictText } from "./team.ts"
import { readyJson } from "./json.ts"
import { type Found, type SearchAsk, searchTool } from "./search.ts"
import { CALCULATE, calculateTool, filePart, ModelError, READ_WEB_PAGE, readPageTool, type ToolCall, toolLoop, WEB_SEARCH, type ToolResult, type Shape, type ToolSpec, toolSpec } from "./toolloop.ts"

export { ModelError, type ToolCall, type ToolSpec } from "./toolloop.ts"
export { loopStart } from "./stream.ts"

/** One part of a team's run, as saved and shown. */
export interface TeamStep {
  name: string
  kind?: StepKind
  status: "waiting" | "running" | "done" | "error"
  text: string
  thinking: string
  /** What it's doing right now. */
  doing?: string[]
  /** What it did along the way: "Read example.com", "Opened notes.md". */
  activity?: string[]
  servedBy?: string
  notice?: string
  error?: string
}

export interface TeamDeps {
  /** Streams one answer into the step's text and thinking, and gives any tool calls. Throws ModelError. */
  call(messages: unknown[], into: TeamStep, tools?: ToolSpec[], mayCall?: boolean | string, shape?: Shape): Promise<{ toolCalls: ToolCall[]; reasoning?: unknown[] }>
  /** A web page as text. Without it, agents aren't offered the page reader. */
  readPage?(url: string): Promise<string>
  /** Searches the web. Without it, agents aren't offered that either. */
  search?(ask: SearchAsk): Promise<Found[]>
  /** Something changed that's worth saving straight away. */
  changed(): Promise<void> | void
  /** An agent asked for this to be kept for later tasks. */
  remember?(note: string): void
}

export const MAX_TOOL_ROUNDS = 5
export const MAX_TOOL_CALLS = 10
const MAX_NOTES = 5
const NOTE_CHARS = 300

/** What a verdict must have to be used; the rest can be done without. */
const VERDICT_SHAPE_LOOSE: Shape = { name: "verdict", schema: { type: "object", properties: { pass: { type: "boolean" } }, required: ["pass"] } }

/** Provider answers that no other step could get past either. */
const HOPELESS = new Set([401, 402, 403])

export function toolsFor(team: Team, deps: Pick<TeamDeps, "readPage" | "remember" | "search">): ToolSpec[] {
  if (!team.tools) return []
  return [
    ...(deps.search ? [WEB_SEARCH] : []),
    ...(deps.readPage ? [READ_WEB_PAGE] : []),
    CALCULATE,
    ...(team.files?.length
      ? [
          toolSpec("list_files", "Lists the user's files that you can open.", {}, []),
          toolSpec("read_file", "Opens one of the user's files. Long files come in parts.", { path: { type: "string" }, from: { type: "integer", description: "Character to start from (0 for the beginning)" } }, ["path"]),
        ]
      : []),
    ...(deps.remember
      ? [toolSpec("remember", "Keeps a short fact about the user or their project for future tasks, such as a decision or a preference. Only for things that will matter later.", { note: { type: "string" } }, ["note"])]
      : []),
  ]
}

/** Does what a tool call asks. Problems are answers too: the model reads them and carries on. */
async function useTool(call: ToolCall, args: Record<string, unknown>, team: Team, deps: TeamDeps, notes: string[]): Promise<ToolResult> {
  if (call.name === "read_web_page" && deps.readPage) return readPageTool(String(args.url), deps.readPage)
  if (call.name === "calculate") return calculateTool(String(args.expression))
  if (call.name === "web_search" && deps.search) return searchTool(args, deps.search).catch((e: unknown) => ({ text: `Error: ${e instanceof Error ? e.message : "the search didn't work."} Carry on without it, and say what you couldn't check.` }))
  if (call.name === "list_files") return { text: (team.files ?? []).map((f) => `${f.path} (${f.text.length} characters)`).join("\n") || "There are no files." }
  if (call.name === "read_file") {
    const path = String(args.path)
    const file = team.files?.find((f) => f.path === path) ?? team.files?.find((f) => f.path.toLowerCase().endsWith(path.toLowerCase()) && path !== "")
    if (!file) return { text: `Error: there's no file called ${path}. Use list_files to see what there is.` }
    return { text: filePart(file.path, file.text, Number(args.from) || 0), did: `Opened ${file.path}` }
  }
  if (call.name === "remember" && deps.remember) {
    const note = String(args.note).replace(/\s+/g, " ").trim().slice(0, NOTE_CHARS)
    if (!note) return { text: "Error: the note was empty." }
    if (notes.length >= MAX_NOTES) return { text: "Error: enough has been kept from this task." }
    if (notes.includes(note)) return { text: "Kept." }
    notes.push(note)
    deps.remember(note)
    return { text: "Kept.", did: "Kept a note for next time" }
  }
  return { text: `Error: there's no tool called ${call.name}.` }
}

/** One agent's turn: answers, uses tools when it asks to, and ends with a report in `step.text`. */
async function work(messages: unknown[], team: Team, step: TeamStep, deps: TeamDeps, notes: string[], budget: number) {
  await toolLoop(messages, step, toolsFor(team, deps), {
    call: deps.call,
    changed: deps.changed,
    use: (call, args) => useTool(call, args, team, deps, notes),
    rounds: MAX_TOOL_ROUNDS,
    calls: MAX_TOOL_CALLS,
    budget,
    finish: "That's all the looking up for this task. Write your report now from what you have.",
  })
}

/** How many characters of messages fit, leaving room for the answer (about 4 characters a token). */
export const charBudget = (context?: number) => Math.max(24_000, Math.min(480_000, Math.floor((context && context > 0 ? context : 32_000) * 0.6 * 4)))

/**
 * Runs the team, filling in `steps` (made by newSteps) as it goes. Throws when a step fails,
 * with that step marked; finished steps keep their reports, so the run can be carried on.
 */
export async function runTeam(team: Team, steps: TeamStep[], deps: TeamDeps) {
  const { members } = team
  const offset = team.plan ? 1 : 0
  const budget = charBudget(team.context)
  const notes: string[] = []
  const task = fitText(team.task, Math.floor(budget * 0.6))
  const reportChars = Math.floor((budget * 0.35) / Math.max(1, members.length - 1))
  const reports = () => steps.slice(offset, offset + members.length).map((s) => s.text)

  const run = async (step: TeamStep, body: () => Promise<void>) => {
    step.status = "running"
    await deps.changed()
    try {
      await body()
    } catch (e) {
      Object.assign(step, { status: "error", error: e instanceof Error ? e.message : String(e) })
      throw e
    }
    // The thinking was only worth showing while it ran.
    Object.assign(step, { status: "done", thinking: "" })
    await deps.changed()
  }
  /** For the plan and the check: if one can't be made, the work still goes ahead without it. */
  const optional = async (step: TeamStep, without: string, body: () => Promise<void>) => {
    try {
      await run(step, body)
    } catch (e) {
      if (!(e instanceof ModelError) || HOPELESS.has(e.code ?? 0)) throw e
      Object.assign(step, { status: "done", thinking: "", error: undefined, notice: `${without} (${e.message})` })
      await deps.changed()
    }
  }

  let plan = ""
  if (team.plan) {
    const step = steps[0]
    if (step.status !== "done")
      await optional(step, "Couldn't make a plan, so the agents work from the task itself.", async () => {
        await deps.call(planMessages(task, members), step, undefined, false, PLAN_SHAPE)
        if (!step.text.trim()) throw new ModelError("The model answered with nothing.")
        step.text = planText(step.text)
      })
    plan = step.text
  }

  const messagesFor = (i: number) => teamMessages(task, members, i, reports(), { plan: plan || undefined, tools: team.tools, reportChars: members.length > 1 ? reportChars : undefined }) as unknown[]
  for (let i = 0; i < members.length; i++) {
    const step = steps[offset + i]
    if (step.status !== "done") await run(step, () => work(messagesFor(i), team, step, deps, notes, budget))
  }

  if (!team.plan) return
  const checker = steps[steps.length - 1]
  if (checker.status === "done") return
  await optional(checker, "Couldn't check the work, so look it over yourself.", async () => {
    let revised = false
    for (;;) {
      // Asked again if the answer can't be read, since a check nobody can read is no check.
      await readyJson(
        checkMessages(task, members, reports(), plan, Math.floor((budget * 0.7) / members.length)),
        VERDICT_SHAPE_LOOSE,
        (m, into) => deps.call(m, into, undefined, false, VERDICT_SHAPE),
        () => Object.assign(checker, { text: "" }),
      )
      const verdict = readVerdict(checker.text, members)
      if (!verdict) {
        checker.notice = "The check didn't give a clear answer, so look the work over yourself."
        checker.text = fitText(checker.text.trim(), 2_000)
        return
      }
      checker.text = verdictText(verdict, revised)
      if (verdict.pass || revised) return
      // One round of fixes, by whoever the checker named, then a last check.
      revised = true
      ;(checker.activity ??= []).push(`Asked ${members[verdict.fixBy].name} to fix ${verdict.issues.length} thing${verdict.issues.length === 1 ? "" : "s"}`)
      await fix(verdict.fixBy, verdict.issues)
    }
  })

  async function fix(i: number, issues: string[]) {
    const step = steps[offset + i]
    const before = step.text
    const messages = [
      ...messagesFor(i),
      { role: "assistant", content: before },
      { role: "user", content: `Your report was checked, and these need fixing:\n${issues.map((x) => `- ${x}`).join("\n")}\n\nReply with the whole report again, corrected, in the same shape. Include every file and section, not only the changed parts.` },
    ]
    step.status = "running"
    step.text = ""
    await deps.changed()
    try {
      await deps.call(messages, step)
      if (!step.text.trim()) throw new ModelError("The model answered with nothing.")
      ;(step.activity ??= []).push("Revised after the check")
    } catch (e) {
      // The first report still stands.
      step.text = before
      if (!(e instanceof ModelError)) throw e
      step.notice = `Couldn't revise this after the check (${e.message})`
    } finally {
      Object.assign(step, { status: "done", thinking: "" })
    }
    await deps.changed()
  }
}

/** The steps for a run, with any already finished filled in. */
export function newSteps(team: Team): TeamStep[] {
  return teamSteps(team).map(({ name, kind }, i) => {
    const text = team.done?.[i] ?? ""
    return { name, kind, status: text.trim() ? "done" : "waiting", text, thinking: "" }
  })
}
