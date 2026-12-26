// Background AI jobs: a reply is generated on the server, so it keeps going when the app is
// closed or the phone locks. The app posts the request to /api/jobs (an edge function), which
// saves it and starts the run-job background function (up to 15 minutes). That function
// streams from OpenRouter and saves the text as it arrives. The app reads the
// progress back, and picks the reply up again when it's opened later.
//
// Keys are never stored: they travel with the start request only. The request itself is
// deleted as soon as the job starts, and finished jobs are deleted once the app has them (or
// after a day).
import { billedExtra, freeFallback, isFreeModel, json, PLACEHOLDER_KEY, siteKey, whoseKey } from "./proxy.ts"
export { readStream } from "./stream.ts"
export { NO_ANSWER } from "./toolloop.ts"
import { purgeLimits } from "./limit.ts"
import { type Effort, EFFORTS, MAX_MODELS, modelCaller, modelParams } from "./caller.ts"
import { type ChatTarget, type Handover, runChat } from "./chat.ts"
import { charBudget, newSteps, runTeam, type TeamStep } from "./orchestrate.ts"
import { type Found, type SearchAsk, searchTool } from "./search.ts"
import { calculateTool, ModelError, pageText, readPageTool, type ToolSpec } from "./toolloop.ts"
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
  /** Models to try if the first one can't answer. */
  models?: string[]
  messages: unknown[]
  /** How hard to think; `reasoning` is the older way of asking for "high". */
  effort?: Effort
  reasoning?: boolean
  /** What the model may use while it answers. Ones only the app can do are handed back to it. */
  tools?: ToolSpec[]
  /** Look the answer over before it's final (see chat.ts). */
  check?: boolean
  /** A job with several stages, which needs more goes with the tools (see chat.ts). */
  long?: boolean
  /** A tool that has to be used before an answer counts. */
  first?: string
  /** OpenRouter's own web search, which is billed. */
  search?: boolean
  /** The model's context window in tokens. */
  context?: number
  /** Agents working on a task in order, each reporting back (see team.ts). */
  team?: Team
}

export interface JobSecrets {
  openrouterKey?: string
  /** This device's pass for paid models on the site's key (passcode.ts). */
  sitePass?: string
}

export interface JobRecord extends ChatTarget {
  status: "queued" | "running" | "done" | "error" | "stopped"
  /** A chat reply that needs the app to look something up before it can go on. */
  handover?: Handover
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
const MAX_RETRY_WAIT_S = 8
/** A team can wait longer: free models allow about 20 requests a minute, and it uses several. */
const MAX_TEAM_WAIT_S = 30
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
    key = siteKey(env)
    if (!key) return { error: "Add your free OpenRouter key in Settings to start chatting.", code: 401 }
    if (!paidUnlocked(secrets.sitePass, env)) {
      if (![input.model, ...(input.models ?? [])].every(isFreeModel)) return { error: "The site's key only works with free models.", code: 403 }
      if (input.search) return { error: "Searching the web is a paid feature.", code: 403 }
      const extra = billedExtra({ messages: input.messages, ...(input.tools ? { tools: input.tools } : {}) })
      if (extra) return { error: extra, code: 403 }
    }
  }
  const { model: _, ...extra } = modelParams(input.model, input.models ?? freeFallback(input.model).models, input.effort ?? (input.reasoning ? "high" : undefined))
  return { url: `${openrouterOrigin}/v1/chat/completions`, key, extra }
}

const MAX_TOOLS = 24
const MAX_TOOLS_CHARS = 40_000

/** The parts of a request that say how it's answered, or what's wrong with them. */
function readOptions(i: Partial<JobInput>): Pick<JobInput, "models" | "effort" | "tools" | "check" | "long" | "first" | "search" | "context"> | string {
  const out: ReturnType<typeof readOptions> = {}
  if (i.models !== undefined) {
    if (!Array.isArray(i.models) || i.models.length > MAX_MODELS || !i.models.every((m) => typeof m === "string" && m && m.length <= 200)) return "The models couldn't be read."
    if (i.models.length) out.models = i.models
  }
  if (i.effort !== undefined) {
    if (!EFFORTS.includes(i.effort)) return "Unknown thinking level."
    out.effort = i.effort
  }
  if (i.tools !== undefined) {
    const ok = Array.isArray(i.tools) && i.tools.length <= MAX_TOOLS && i.tools.every((t) => t?.type === "function" && /^[\w-]{1,64}$/.test(t.function?.name ?? "") && typeof t.function.parameters === "object")
    if (!ok || JSON.stringify(i.tools).length > MAX_TOOLS_CHARS) return "The tools couldn't be read."
    if (i.tools.length) out.tools = i.tools
  }
  if (i.check === true) out.check = true
  if (i.long === true) out.long = true
  if (typeof i.first === "string" && out.tools?.some((t) => t.function.name === i.first)) out.first = i.first
  if (i.search === true) out.search = true
  if (typeof i.context === "number" && i.context > 0) out.context = i.context
  return out
}

function readInput(raw: unknown): JobInput | string {
  const i = raw as Partial<JobInput> | undefined
  if (!i || i.provider !== "openrouter") return "Unknown provider."
  if (typeof i.model !== "string" || !i.model || i.model.length > 200) return "Missing model."
  const options = readOptions(i)
  if (typeof options === "string") return options
  if (i.team !== undefined) {
    const team = readTeam(i.team)
    if (typeof team === "string") return team
    return { provider: i.provider, model: i.model, messages: [], reasoning: !!i.reasoning, ...options, team }
  }
  if (!Array.isArray(i.messages) || !i.messages.length) return "Missing messages."
  return { provider: i.provider, model: i.model, messages: i.messages, reasoning: !!i.reasoning, ...options }
}

/**
 * The /api/jobs endpoints:
 * POST /api/jobs {input, secrets} starts a job and returns {id};
 * GET /api/jobs/:id?text=N&thinking=M&rev=R returns its progress: text after the first N
 * characters, or from the start if it's been started again since (its `rev` has gone up);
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
    const start = from("rev") === (job.rev ?? 0) ? from("text") : 0
    return json(200, { ...job, text: job.text.slice(start), thinking: job.thinking.slice(from("thinking")), textLength: job.text.length, thinkingLength: job.thinking.length })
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

/** Searches the web, when the site has a key for that. Throws when it can't just now. */
export type Search = (ask: SearchAsk, owner: boolean) => Promise<Found[]>

/** Runs a job to the end. Called by the background function; never throws (a throw would retry it). */
export async function runJob(id: string, secrets: JobSecrets, deps: { store: JobStore; env: (name: string) => string | undefined; openrouterOrigin?: string; siteUrl?: string; search?: Search }) {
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
  const named = whoseKey(!!userOpenRouterKey(secrets.openrouterKey), up.key)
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
    }).then(named)
  let retried = 0
  const call = modelCaller({
    post,
    params: { model: input.model, ...up.extra },
    search: input.search,
    signal: controller.signal,
    progress,
    patience: input.team ? MAX_TEAM_WAIT_S : MAX_RETRY_WAIT_S,
    retried: () => void retried++,
  })
  const changed = () => save().catch(() => {})
  const { siteUrl } = deps
  // Through the site's own reader, which checks addresses and runs apart from this function.
  const readPage = siteUrl
    ? async (url: string) => {
        const res = await fetch(`${siteUrl}/api/read?url=${encodeURIComponent(url)}`, { signal: controller.signal })
        const page = (await res.json().catch(() => ({}))) as Parameters<typeof pageText>[0] & { error?: { message?: string } }
        if (!res.ok || !page.text) throw new Error(page.error?.message ?? `the page couldn't be read (${res.status}).`)
        return pageText(page)
      }
    : undefined
  const owner = paidUnlocked(secrets.sitePass, deps.env)
  const search = deps.search && ((ask: SearchAsk) => deps.search!(ask, owner))
  try {
    if (input.team) {
      const steps = newSteps(input.team)
      job.steps = steps
      await runTeam(input.team, steps, { call, changed, remember: (note) => void (job.memory ??= []).push(note), readPage, search })
    } else {
      job.handover = await runChat({ messages: input.messages, tools: input.tools, check: input.check, long: input.long, first: input.first, budget: charBudget(input.context) }, job, {
        call,
        changed,
        use: async (c, args) => {
          if (c.name === "calculate") return calculateTool(String(args.expression))
          if (c.name === "read_web_page" && readPage) return readPageTool(String(args.url), readPage)
          // Without a key, or when it's used up, the app looks in free public sources instead.
          if (c.name === "web_search" && search) return searchTool(args, search).catch(() => undefined)
          return undefined
        },
      })
    }
    job.status = "done"
  } catch (e) {
    const failed = job.steps?.find((st) => st.status === "running" || st.status === "error")
    if (failed) Object.assign(failed, { status: "error", error: failed.error ?? (e instanceof Error ? e.message : String(e)) })
    job.checking = undefined
    job.doing = undefined
    const reason = controller.signal.reason instanceof Error ? controller.signal.reason.message : ""
    if (reason === "cancelled") job.status = "stopped"
    else {
      job.status = "error"
      const message = e instanceof Error ? e.message : String(e)
      job.error = reason === "timeout" ? (input.team ? "The task took longer than 14 minutes. Carry on from here to finish it." : "The reply took longer than 14 minutes and was stopped.") : failed ? `${failed.name}: ${message}` : message
      if (failed && reason === "timeout") failed.error = "Ran out of time."
      if (e instanceof ModelError && e.code) job.code = e.code
      // What it had looked up goes back to the app, which can carry on from there.
      if (e instanceof ModelError && e.trail) job.handover = { calls: [], messages: e.trail }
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
      ...(job.servedBy && job.servedBy !== input.model ? { servedBy: job.servedBy } : {}),
      ...(job.activity ? { lookups: job.activity.length } : {}),
      ...(job.handover ? { handover: true } : {}),
      ...(retried ? { retried } : {}),
    }),
  )
  if (job.status === "stopped") await forget()
  else await save().catch(() => {})
}
