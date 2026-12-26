// One chat reply, start to finish: the model answers, looking things up when it needs to, and
// hard questions get a check before the answer stands. Shared by the background job (jobs.ts)
// and the app (which runs replies itself when the server can't). Unit tested.
import { readyJson } from "./json.ts"
import { fitText } from "./team.ts"
import { CHECK_FIRST, type LoopTarget, ModelError, note, onwards, replaceText, saidSoFar, type Shape, type ToolCall, toolLoop, type ToolResult, type ToolSpec } from "./toolloop.ts"

/** How many times the model may go back to its tools for one answer, and how many it may use. */
export const CHAT_ROUNDS = 7
export const CHAT_CALLS = 16
/** The same for work with several stages: research, writing and testing code. */
export const LONG_ROUNDS = 18
export const LONG_CALLS = 48

export interface ChatTarget extends LoopTarget {
  thinking: string
  notice?: string
  servedBy?: string
  /** The answer is written and being looked over. */
  checking?: boolean
}

export interface ChatInput {
  messages: unknown[]
  tools?: ToolSpec[]
  /** Look the answer over, and correct it if something's wrong, before it's final. */
  check?: boolean
  /** A job with several stages, which needs more goes with the tools. */
  long?: boolean
  /** A tool that has to be used before an answer counts. */
  first?: string
  /** Characters of messages that fit the model. */
  budget: number
}

export interface ChatDeps {
  call(messages: unknown[], into: ChatTarget, tools?: ToolSpec[], mayCall?: boolean | string, shape?: Shape): Promise<{ toolCalls: ToolCall[]; reasoning?: unknown[] }>
  /** Does what a tool call asks; undefined when only the user's device can. */
  use(call: ToolCall, args: Record<string, unknown>): Promise<ToolResult | undefined>
  changed(): Promise<void> | void
}

/** Where a reply stopped to let the user's device look something up. */
export interface Handover {
  calls: ToolCall[]
  /** Everything said since the messages it started with, to go back with the results. */
  messages: unknown[]
}

const ENOUGH = "That's all the looking up for this question. Answer now from what you have, and say if something couldn't be checked."

/** Runs a reply. Gives a handover when it can't go on without the user's device. */
export async function runChat(input: ChatInput, into: ChatTarget, deps: ChatDeps): Promise<Handover | undefined> {
  const messages = [...input.messages]
  try {
    return await converse(messages, input, into, deps)
  } catch (e) {
    const since = messages.slice(input.messages.length)
    const done = since.findLastIndex((m) => (m as { role?: string }).role === "tool")
    if (e instanceof ModelError && done >= 0) e.trail = since.slice(0, done + 1)
    throw e
  }
}

async function converse(messages: unknown[], input: ChatInput, into: ChatTarget, deps: ChatDeps): Promise<Handover | undefined> {
  const waiting = await toolLoop(messages, into, input.tools ?? [], {
    ...deps,
    rounds: input.long ? LONG_ROUNDS : CHAT_ROUNDS,
    calls: input.long ? LONG_CALLS : CHAT_CALLS,
    budget: input.budget,
    finish: ENOUGH,
    first: input.first,
  })
  if (waiting.length) {
    // "Let me look that up" isn't part of the answer.
    replaceText(into, saidSoFar(messages))
    return { calls: waiting, messages: messages.slice(input.messages.length) }
  }
  await finish(messages, input, into, deps)
  // Half an answer can't be judged, only shown for what it is.
  if (!cutOff(into)) await review(messages, input, into, deps)
  return undefined
}

const cutOff = (into: ChatTarget) => /length limit|connection ended/.test(into.notice ?? "")
const MAX_MORE = 2
const MORE = "You were cut off. Carry on from exactly where you stopped, even if it's mid-sentence or mid-line. Don't repeat anything, don't comment on it, and don't open a new code block if you were inside one."

/** Has an answer that was cut off carried on to its end. */
async function finish(messages: unknown[], input: ChatInput, into: ChatTarget, deps: ChatDeps) {
  for (let i = 0; i < MAX_MORE && cutOff(into); i++) {
    const { notice } = into
    const rest = onwards(into)
    const conversation = [...messages, { role: "assistant", content: into.text }, { role: "user", content: MORE }]
    const more = await deps
      .call(conversation, rest, input.tools?.length ? input.tools : undefined, false)
      .then(() => !!rest.text.trim())
      .catch(skip)
    if (!more) {
      into.notice = notice
      return
    }
  }
}

/**
 * Faults that can be seen without asking anyone: data that won't parse, and code blocks left
 * open. Anything found goes back to the model, however simple the question was.
 */
export function plainFaults(text: string): string[] {
  const faults: string[] = []
  const fences = text.match(/^ {0,3}(```+|~~~+)/gm)?.length ?? 0
  if (fences % 2) faults.push("A code block is opened but never closed, so the answer looks cut off.")
  for (const m of text.matchAll(/^```json[^\n]*\n([\s\S]*?)^```/gim)) {
    try {
      JSON.parse(m[1])
    } catch (e) {
      // "..." and comments are how examples are abbreviated; those aren't meant to parse.
      if (!/\.\.\.|…|^\s*\/\//m.test(m[1])) faults.push(`A JSON block isn't valid JSON (${(e as Error).message}).`)
    }
  }
  return faults
}

const REVIEW: Shape = {
  name: "review",
  schema: {
    type: "object",
    properties: {
      reasoning: { type: "string", description: "Work the question out yourself first, briefly, then compare" },
      problems: {
        type: "array",
        description: "Only mistakes that make the answer wrong, misleading or incomplete. Empty when it's right.",
        items: { type: "string", description: "What's wrong and what it should be" },
      },
    },
    required: ["reasoning", "problems"],
    additionalProperties: false,
  },
}

const REVIEWER = `You check an assistant's answer before the user sees it.

First work the question out for yourself, briefly. Then look for:
- wrong facts, sums, dates, logic or code
- claims that go against the files, pages or tool results it was given
- specific details (names, figures, quotes, sources) that nothing supports and that are stated as certain
- parts of the question that weren't answered, or instructions about format that weren't followed

Don't raise style, tone, length or extra ideas. Saying honestly that something is unknown is not a problem. If you aren't sure something is wrong, leave it out.

Reply with only JSON: {"reasoning": "...", "problems": ["..."]}`

const text = (content: unknown): string =>
  typeof content === "string" ? content : Array.isArray(content) ? content.map((p: { type?: string; text?: string }) => (p.type === "text" ? (p.text ?? "") : `[${p.type === "image_url" ? "picture" : p.type}]`)).join("\n") : ""

/** What the reviewer sees: the question, what was looked up, and the answer. */
export function reviewMessages(messages: unknown[], answer: string, budget: number) {
  const list = messages as { role: string; content: unknown }[]
  const start = list.findLastIndex((m) => m.role === "user" && ![ENOUGH, CHECK_FIRST].includes(text(m.content)))
  const found = list.slice(start + 1).filter((m) => m.role === "tool")
  const share = Math.floor(budget * 0.25)
  return [
    { role: "system", content: REVIEWER },
    {
      role: "user",
      content: [
        `<question>\n${fitText(text(list[start]?.content), share)}\n</question>`,
        found.length ? `<looked_up>\n${fitText(found.map((m) => text(m.content)).join("\n\n"), share)}\n</looked_up>` : "",
        `<answer>\n${fitText(answer, share)}\n</answer>`,
      ]
        .filter(Boolean)
        .join("\n\n"),
    },
  ]
}

/** Looks the answer over and has it corrected once if it needs it. The first answer stands if that fails. */
async function review(messages: unknown[], input: ChatInput, into: ChatTarget, deps: ChatDeps) {
  const scratch = (): ChatTarget => ({ text: "", thinking: "" })
  const problems = plainFaults(into.text)
  let checked = false
  if (input.check) {
    into.checking = true
    await deps.changed()
    const verdict = (await readyJson(reviewMessages(messages, into.text, input.budget), REVIEW, (m, draft) => deps.call(m, draft, undefined, false, REVIEW), scratch).catch(skip)) as { problems: string[] } | undefined
    checked = !!verdict
    problems.push(...(verdict?.problems ?? []).map((p) => p.trim()).filter(Boolean).slice(0, 6))
  }
  if (problems.length) {
    into.checking = true
    await deps.changed()
    // Written to one side, so the user keeps the first answer until there's a better one.
    const better = scratch()
    const fix = [
      ...messages,
      { role: "assistant", content: into.text },
      {
        role: "user",
        content: `Before this goes to the user, it was checked and these points were raised:\n${problems.map((p) => `- ${p}`).join("\n")}\n\nConsider each one: fix what's right, ignore what's mistaken. Then write the complete final answer again. Don't mention the check or that anything changed.`,
      },
    ]
    const done = await deps
      .call(fix, better, input.tools?.length ? input.tools : undefined, false)
      .then(() => !!better.text.trim())
      .catch(skip)
    if (done && !cutOff(better)) {
      replaceText(into, better.text)
      into.notice = better.notice
      note(into, { text: "", did: "Checked the answer and corrected it" })
    }
  } else if (checked) note(into, { text: "", did: "Checked the answer" })
  into.checking = undefined
}

/** A check that can't be made isn't worth losing the answer over; being stopped is. */
function skip(e: unknown): undefined {
  if (e instanceof ModelError) return undefined
  throw e
}
