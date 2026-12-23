// Reading a chat answer as it streams in, for the background job and the app alike: text,
// reasoning, tool calls and citations, with the checks that catch a stream gone wrong.
import { ModelError, type ToolCall } from "./toolloop.ts"

/** OpenRouter sends something at least every few seconds, even while a model is thinking. */
const STALL_MS = 90_000

export interface ReasoningBlock {
  type?: string
  index?: number
  text?: string
  summary?: string
  signature?: string | null
  [k: string]: unknown
}

/** Joins the pieces a reasoning block streams in as, so it can be handed back whole. */
function addReasoning(blocks: ReasoningBlock[], piece: ReasoningBlock) {
  const last = blocks.at(-1)
  if (!last || last.type !== piece.type || last.index !== piece.index || piece.type === "reasoning.encrypted") return void blocks.push({ ...piece })
  for (const [k, v] of Object.entries(piece)) {
    if (k === "text" || k === "summary") last[k] = (last[k] ?? "") + String(v ?? "")
    else if (v !== undefined && v !== null) last[k] = v
  }
}

interface Chunk {
  model?: string
  error?: { message?: string; code?: number | string }
  choices?: {
    finish_reason?: string | null
    delta?: {
      content?: string | null
      reasoning?: string | null
      reasoning_details?: ReasoningBlock[]
      annotations?: { type?: string; url_citation?: { url?: string; title?: string } }[]
      tool_calls?: { index?: number; id?: string; function?: { name?: string; arguments?: string } }[]
    }
  }[]
}

/** What a stream is read into: a job, or one step of a team's. */
export interface StreamTarget {
  text: string
  thinking: string
  servedBy?: string
  notice?: string
  /** Pages the answer cites, when the provider searched the web for it. */
  sources?: Source[]
}

export interface Source {
  title: string
  url: string
}

export interface StreamResult {
  toolCalls: ToolCall[]
  /** The model's reasoning as it gave it. Some models must get it back with their tool results. */
  reasoning: ReasoningBlock[]
}

/** One read, or an error when nothing at all arrives for too long. */
async function readOrStall(reader: ReadableStreamDefaultReader<Uint8Array>, ms: number) {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([reader.read(), new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new ModelError("The model stopped responding partway. Try again, or pick another model.")), ms)))])
  } finally {
    clearTimeout(timer)
  }
}

/** Reads an SSE chat-completions stream into the record, calling `progress` as it goes. Gives any tool calls. */
export async function readStream(body: ReadableStream<Uint8Array>, job: StreamTarget, progress: () => Promise<void>, stallMs = STALL_MS): Promise<StreamResult> {
  const decoder = new TextDecoder()
  const reader = body.getReader()
  const calls = new Map<number, ToolCall>()
  const reasoning: ReasoningBlock[] = []
  let buffer = ""
  let finished = false
  let checked = 0
  try {
    for (;;) {
      const { done, value } = await readOrStall(reader, stallMs)
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split("\n")
      buffer = lines.pop()!
      for (const line of lines) {
        if (!line.startsWith("data:")) continue
        const data = line.slice(5).trim()
        if (!data) continue
        if (data === "[DONE]") {
          finished = true
          continue
        }
        let chunk: Chunk
        try {
          chunk = JSON.parse(data)
        } catch {
          continue
        }
        if (chunk.error) throw new ModelError(chunk.error.message ?? "The model stopped with an error.", Number(chunk.error.code) || undefined)
        if (!job.servedBy && chunk.model) job.servedBy = chunk.model
        const choice = chunk.choices?.[0]
        const delta = choice?.delta
        if (delta?.reasoning) job.thinking += delta.reasoning
        else for (const d of delta?.reasoning_details ?? []) job.thinking += d.text ?? d.summary ?? ""
        for (const d of delta?.reasoning_details ?? []) addReasoning(reasoning, d)
        for (const a of delta?.annotations ?? []) {
          const url = a.url_citation?.url
          if (url && !job.sources?.some((x) => x.url === url)) (job.sources ??= []).push({ title: a.url_citation?.title || url, url })
        }
        if (delta?.content) job.text += delta.content
        for (const t of delta?.tool_calls ?? []) {
          const at = t.index ?? 0
          const call = calls.get(at) ?? { id: "", name: "", args: "" }
          if (t.id) call.id = t.id
          if (t.function?.name) call.name = t.function.name
          call.args += t.function?.arguments ?? ""
          calls.set(at, call)
        }
        if (choice?.finish_reason) finished = true
        if (choice?.finish_reason === "length") job.notice = "The response hit the length limit."
        if (choice?.finish_reason === "error") throw new ModelError("The model stopped with an error. Try again or pick another model.")
      }
      if (job.text.length - checked > 2_000) {
        checked = job.text.length
        const loop = loopStart(job.text)
        if (loop !== undefined) {
          job.text = job.text.slice(0, loop)
          job.notice = "The model started repeating itself, so it was stopped."
          finished = true
          break
        }
      }
      await progress()
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
  if (!finished && job.text) job.notice = "The connection ended before the reply was finished."
  return { toolCalls: [...calls].sort(([a], [b]) => a - b).map(([i, c]) => ({ ...c, id: c.id || `call_${i}` })), reasoning }
}

/**
 * Whether the end of a text is one piece over and over, which some models fall into until
 * they run out of room. Gives where the repeats begin, so they can be cut to one.
 */
export function loopStart(text: string, least = 1_600): number | undefined {
  const tail = text.slice(-6_000)
  if (tail.length < least) return undefined
  for (let period = 1; period <= 500; period++) {
    let i = tail.length - 1
    while (i >= period && tail[i] === tail[i - period]) i--
    const run = tail.length - 1 - i
    if (run >= Math.max(least, period * 5)) return text.length - run
  }
  return undefined
}
