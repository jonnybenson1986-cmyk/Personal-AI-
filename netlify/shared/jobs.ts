// Background AI jobs: a reply is generated on the server, so it keeps going when the app is
// closed or the phone locks. The app posts the request to /api/jobs (an edge function), which
// saves it and starts the run-job background function (up to 15 minutes). That function
// streams from OpenRouter and saves the text as it arrives. The app reads the
// progress back, and picks the reply up again when it's opened later.
//
// Keys are never stored: they travel with the start request only. The request itself is
// deleted as soon as the job starts, and finished jobs are deleted once the app has them (or
// after a day).
import { billedExtra, freeFallback, isFreeModel, json, PLACEHOLDER_KEY } from "./proxy.ts"
import { purgeLimits } from "./limit.ts"
import { loopStart, ModelError, newSteps, runTeam, type TeamStep, type ToolCall, type ToolSpec } from "./orchestrate.ts"
import { paidUnlocked } from "./passcode.ts"
import { readTeam, type Team } from "./team.ts"

export interface JobStore {
  get(key: string): Promise<unknown>
  set(key: string, value: unknown): Promise<void>
  delete(key: string): Promise<void>
  list(prefix: string): Promise<string[]>
}

export interface JobInput {
  provider: "openrouter"
  model: string
  messages: unknown[]
  reasoning?: boolean
  /** Agents working on a task in order, each reporting back (see team.ts). */
  team?: Team
}

export interface JobSecrets {
  openrouterKey?: string
  /** This device's pass for paid models on the site's key (passcode.ts). */
  sitePass?: string
}

export interface JobRecord {
  status: "queued" | "running" | "done" | "error" | "stopped"
  text: string
  thinking: string
  servedBy?: string
  notice?: string
  error?: string
  /** HTTP status of a failed upstream request, so the app can explain it. */
  code?: number
  /** Each agent's report, for a team job. */
  steps?: TeamStep[]
  /** Notes agents asked to keep for later tasks. */
  memory?: string[]
  updated: number
}

const MAX_INPUT = 8 * 1024 * 1024
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** Upstream answers worth one more try before any text: busy, rate-limited, or briefly down. */
const RETRYABLE = new Set([429, 500, 502, 503, 504])
const MAX_RETRY_WAIT_S = 8
/** A team can wait longer: free models allow about 20 requests a minute, and it uses several. */
const MAX_TEAM_WAIT_S = 30
/** OpenRouter sends something at least every few seconds, even while a model is thinking. */
const STALL_MS = 90_000
export const NO_ANSWER = "The model answered with nothing. Try again, or pick another model."
const KEEP_MS = 24 * 60 * 60 * 1000
/** Stops a little before the 15-minute limit, so the job can still record what happened. */
const RUN_LIMIT_MS = 14 * 60 * 1000
const SAVE_EVERY_MS = 700

export const OPENROUTER_ORIGIN = "https://openrouter.ai/api"

/** The time in the id lets old jobs be cleaned up without reading them. */
export const newJobId = () => `${Date.now().toString(36)}-${crypto.randomUUID()}`
export const validJobId = (id: string) => /^[0-9a-z]{6,12}-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)
const jobTime = (id: string) => parseInt(id.split("-")[0], 36)

const userOpenRouterKey = (k?: string) => (k && k !== PLACEHOLDER_KEY && k.startsWith("sk-or-") ? k : undefined)

/** Where a job's request goes and with which key, or why it can't run. */
export function upstreamFor(input: JobInput, secrets: JobSecrets, env: (name: string) => string | undefined, openrouterOrigin = OPENROUTER_ORIGIN) {
  let key = userOpenRouterKey(secrets.openrouterKey)
  if (!key) {
    key = env("OPENROUTER_API_KEY")
    if (!key) return { error: "Add your free OpenRouter key in Settings to start chatting.", code: 401 }
    if (!paidUnlocked(secrets.sitePass, env)) {
      if (!isFreeModel(input.model)) return { error: "The site's key only works with free models.", code: 403 }
      const extra = billedExtra({ messages: input.messages })
      if (extra) return { error: extra, code: 403 }
    }
  }
  return { url: `${openrouterOrigin}/v1/chat/completions`, key, extra: { ...freeFallback(input.model), ...(input.reasoning ? { reasoning: { effort: "high" } } : {}) } }
}

function readInput(raw: unknown): JobInput | string {
  const i = raw as Partial<JobInput> | undefined
  if (!i || i.provider !== "openrouter") return "Unknown provider."
  if (typeof i.model !== "string" || !i.model || i.model.length > 200) return "Missing model."
  if (i.team !== undefined) {
    const team = readTeam(i.team)
    if (typeof team === "string") return team
    return { provider: i.provider, model: i.model, messages: [], reasoning: !!i.reasoning, team }
  }
  if (!Array.isArray(i.messages) || !i.messages.length) return "Missing messages."
  return { provider: i.provider, model: i.model, messages: i.messages, reasoning: !!i.reasoning }
}

/**
 * The /api/jobs endpoints:
 * POST /api/jobs {input, secrets} starts a job and returns {id};
 * GET /api/jobs/:id?text=N&thinking=M returns its progress (text after the first N characters);
 * POST /api/jobs/:id/cancel stops it; DELETE /api/jobs/:id removes it.
 */
export async function jobsApi(
  req: Request,
  deps: { store: JobStore; env: (name: string) => string | undefined; start: (body: string) => Promise<Response>; allowStart?: boolean },
) {
  const url = new URL(req.url)
  const [, , , id, action] = url.pathname.split("/")
  const { store } = deps

  if (!id) {
    // Starts come through /api/job-start, which the site rate-limits per visitor.
    if (req.method !== "POST" || deps.allowStart === false) return json(405, { error: { message: "Method not allowed" } })
    const body = await req.text()
    if (body.length > MAX_INPUT) return json(413, { error: { message: "That's too much to send in one message." } })
    let parsed: { input?: unknown; secrets?: JobSecrets; idempotencyKey?: unknown }
    try {
      parsed = JSON.parse(body)
    } catch {
      return json(400, { error: { message: "Invalid request." } })
    }
    const input = readInput(parsed.input)
    if (typeof input === "string") return json(400, { error: { message: input } })
    const secrets: JobSecrets = { openrouterKey: parsed.secrets?.openrouterKey, sitePass: parsed.secrets?.sitePass }
    // Problems that are known now are reported now, not as a failed job.
    const up = upstreamFor(input, secrets, deps.env)
    if ("error" in up) return json(up.code ?? 400, { error: { message: up.error } })
    // A start repeated with the same key (the app retrying after a dropped connection) gets the
    // job that's already running instead of a second one.
    const idem = typeof parsed.idempotencyKey === "string" && UUID.test(parsed.idempotencyKey) ? `idem/${parsed.idempotencyKey}` : undefined
    const earlier = idem && ((await store.get(idem)) as string | null)
    if (earlier && validJobId(earlier) && (await store.get(`job/${earlier}`))) return json(201, { id: earlier, replay: true })
    const jobId = newJobId()
    if (idem) await store.set(idem, jobId)
    await store.set(`input/${jobId}`, input)
    await store.set(`job/${jobId}`, { status: "queued", text: "", thinking: "", updated: Date.now() } satisfies JobRecord)
    let started: Response | undefined
    try {
      started = await deps.start(JSON.stringify({ id: jobId, secrets }))
    } catch {
      // Handled below.
    }
    if (!started || started.status >= 300) {
      await Promise.all([store.delete(`input/${jobId}`), store.delete(`job/${jobId}`), ...(idem ? [store.delete(idem)] : [])])
      return json(503, { error: { message: "Background replies aren't available on this server." } })
    }
    return json(201, { id: jobId })
  }

  if (!validJobId(id)) return json(404, { error: { message: "No such job." } })
  if (req.method === "GET" && !action) {
    const job = (await store.get(`job/${id}`)) as JobRecord | null
    if (!job) return json(404, { error: { message: "This reply is no longer on the server." } })
    const from = (name: string) => Math.max(0, Number(url.searchParams.get(name)) || 0)
    return json(200, { ...job, text: job.text.slice(from("text")), thinking: job.thinking.slice(from("thinking")), textLength: job.text.length, thinkingLength: job.thinking.length })
  }
  if (req.method === "POST" && action === "cancel") {
    await store.set(`cancel/${id}`, true)
    return json(200, { ok: true })
  }
  if (req.method === "DELETE" && !action) {
    await Promise.all([store.delete(`job/${id}`), store.delete(`cancel/${id}`), store.delete(`input/${id}`)])
    return json(200, { ok: true })
  }
  return json(405, { error: { message: "Method not allowed" } })
}

/** Removes jobs (and leftovers) older than a day. */
export async function purgeOld(store: JobStore, now = Date.now()) {
  await purgeLimits(store, now).catch(() => {})
  for (const prefix of ["job/", "input/", "cancel/"]) {
    const keys = await store.list(prefix)
    await Promise.all(keys.filter((k) => now - jobTime(k.slice(prefix.length)) > KEEP_MS).map((k) => store.delete(k)))
  }
  // Start keys hold the job id they started, which carries its time.
  for (const k of await store.list("idem/")) {
    const id = (await store.get(k)) as string | null
    if (!id || !validJobId(id) || now - jobTime(id) > KEEP_MS) await store.delete(k)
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
      reasoning_details?: { text?: string; summary?: string }[]
      tool_calls?: { index?: number; id?: string; function?: { name?: string; arguments?: string } }[]
    }
  }[]
}

/** What a stream is read into: a job, or one step of a team's. */
type Target = Pick<JobRecord, "text" | "thinking" | "servedBy" | "notice">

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
export async function readStream(body: ReadableStream<Uint8Array>, job: Target, progress: () => Promise<void>, stallMs = STALL_MS): Promise<{ toolCalls: ToolCall[] }> {
  const decoder = new TextDecoder()
  const reader = body.getReader()
  const calls = new Map<number, ToolCall>()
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
  return { toolCalls: [...calls].sort(([a], [b]) => a - b).map(([i, c]) => ({ ...c, id: c.id || `call_${i}` })) }
}

/** Runs a job to the end. Called by the background function; never throws (a throw would retry it). */
export async function runJob(id: string, secrets: JobSecrets, deps: { store: JobStore; env: (name: string) => string | undefined; openrouterOrigin?: string; siteUrl?: string }) {
  const { store } = deps
  if (!validJobId(id)) return
  const input = (await store.get(`input/${id}`)) as JobInput | null
  // Unknown, or already started (a retry of this function): nothing to do.
  if (!input) return
  await store.delete(`input/${id}`)
  await purgeOld(store).catch(() => {})

  const startedAt = Date.now()
  const job: JobRecord = { status: "running", text: "", thinking: "", updated: Date.now() }
  const save = () => store.set(`job/${id}`, { ...job, updated: Date.now() })
  const up = upstreamFor(input, secrets, deps.env, deps.openrouterOrigin)
  if ("error" in up) {
    Object.assign(job, { status: "error", error: up.error, code: up.code })
    return void (await save().catch(() => {}))
  }
  await save().catch(() => {})
  // Stopped in the app, which has stopped asking about it, so nothing needs keeping.
  const forget = () => Promise.all([store.delete(`job/${id}`), store.delete(`cancel/${id}`)]).catch(() => {})
  if (await store.get(`cancel/${id}`)) return void (await forget())

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(new Error("timeout")), RUN_LIMIT_MS)
  let lastSave = Date.now()
  const progress = async () => {
    if (Date.now() - lastSave < SAVE_EVERY_MS) return
    lastSave = Date.now()
    if (await store.get(`cancel/${id}`)) controller.abort(new Error("cancelled"))
    await save().catch(() => {})
  }
  const post = (body: unknown) =>
    fetch(up.url, {
      method: "POST",
      signal: controller.signal,
      headers: {
        authorization: `Bearer ${up.key}`,
        "content-type": "application/json",
        accept: "text/event-stream",
        ...(deps.siteUrl ? { "http-referer": deps.siteUrl } : {}),
        "x-openrouter-title": "Jonny's AI project",
      },
      body: JSON.stringify(body),
    })
  let retried = 0
  // One more try on a busy or briefly failing provider.
  const send = async (body: unknown) => {
    const res = await post(body)
    if (!RETRYABLE.has(res.status)) return res
    const header = res.headers.get("retry-after")
    const wait = header !== null && header.trim() !== "" && Number.isFinite(Number(header)) ? Math.min(input.team ? MAX_TEAM_WAIT_S : MAX_RETRY_WAIT_S, Number(header)) : 2
    await res.body?.cancel().catch(() => {})
    await new Promise((resolve) => setTimeout(resolve, wait * 1000))
    retried++
    return post(body)
  }
  const failure = async (res: Response) => {
    const text = await res.text().catch(() => "")
    let message = text.slice(0, 500) || `Request failed (${res.status})`
    try {
      const body = JSON.parse(text)
      message = body?.error?.message ?? body?.message ?? message
    } catch {
      // Not JSON: keep the text.
    }
    return { message, code: res.status }
  }
  try {
    if (input.team) {
      const steps = newSteps(input.team)
      job.steps = steps
      let toolsWork = true
      const siteUrl = deps.siteUrl
      const call = async (messages: unknown[], into: TeamStep, tools?: ToolSpec[], mayCall = true): Promise<{ toolCalls: ToolCall[] }> => {
        const request = { model: input.model, messages, stream: true, ...up.extra }
        const offered = tools && toolsWork ? { tools, ...(mayCall ? {} : { tool_choice: "none" }) } : {}
        // One more go when nothing at all comes back.
        for (let attempt = 0; ; attempt++) {
          const res = await send({ ...request, ...offered }).catch((e: unknown) => {
            throw controller.signal.aborted ? e : new ModelError("Couldn't reach OpenRouter. Try again in a minute.")
          })
          if (!res.ok || !res.body) {
            const f = await failure(res)
            // Some models can't use tools: carry on without them.
            if ("tools" in offered && [400, 404].includes(f.code) && /tool/i.test(f.message)) {
              toolsWork = false
              return call(messages, into)
            }
            throw new ModelError(f.message, f.code)
          }
          const answer = await readStream(res.body, into, progress)
          if (into.text.trim() || answer.toolCalls.length || attempt) return answer
        }
      }
      await runTeam(input.team, steps, {
        call,
        changed: () => save().catch(() => {}),
        remember: (note) => void (job.memory ??= []).push(note),
        // Through the site's own reader, which checks addresses and runs apart from this function.
        readPage: siteUrl
          ? async (url) => {
              const res = await fetch(`${siteUrl}/api/read?url=${encodeURIComponent(url)}`, { signal: controller.signal })
              const page = (await res.json().catch(() => ({}))) as { title?: string; text?: string; error?: { message?: string } }
              if (!res.ok || !page.text) throw new Error(page.error?.message ?? `the page couldn't be read (${res.status}).`)
              return [page.title, page.text].filter(Boolean).join("\n\n")
            }
          : undefined,
      })
      job.status = "done"
    } else {
      for (let attempt = 0; job.status === "running"; attempt++) {
        const res = await send({ model: input.model, messages: input.messages, stream: true, ...up.extra })
        if (!res.ok || !res.body) {
          const f = await failure(res)
          Object.assign(job, { status: "error", error: f.message, code: f.code })
          break
        }
        await readStream(res.body, job, progress)
        if (job.text.trim()) job.status = "done"
        // An empty answer isn't a reply: try once more, then say so.
        else if (attempt) Object.assign(job, { status: "error", error: NO_ANSWER })
      }
    }
  } catch (e) {
    const failed = job.steps?.find((st) => st.status === "running" || st.status === "error")
    if (failed) Object.assign(failed, { status: "error", error: failed.error ?? (e instanceof Error ? e.message : String(e)) })
    const reason = controller.signal.reason instanceof Error ? controller.signal.reason.message : ""
    if (reason === "cancelled") job.status = "stopped"
    else {
      job.status = "error"
      const message = e instanceof Error ? e.message : String(e)
      job.error = reason === "timeout" ? (input.team ? "The task took longer than 14 minutes. Carry on from here to finish it." : "The reply took longer than 14 minutes and was stopped.") : failed ? `${failed.name}: ${message}` : message
      if (failed && reason === "timeout") failed.error = "Ran out of time."
      if (e instanceof ModelError && e.code) job.code = e.code
    }
  } finally {
    clearTimeout(timer)
  }
  // One line per job in the function log: what ran and how it ended, never its content or keys.
  console.log(
    JSON.stringify({
      event: "ai-job",
      job: id.slice(0, 13),
      kind: input.team ? "team" : "chat",
      provider: input.provider,
      model: input.model,
      status: job.status,
      ms: Date.now() - startedAt,
      ...(job.code ? { code: job.code } : {}),
      ...(job.steps ? { steps: job.steps.length } : {}),
      ...(retried ? { retried } : {}),
    }),
  )
  if (job.status === "stopped") await forget()
  else await save().catch(() => {})
}
