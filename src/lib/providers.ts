// Asking the AI (OpenRouter, through the site's proxy) for an answer: as a job on the site's
// server when it can, so it finishes with the app closed, or straight from here when it can't.
// Both run the same code (netlify/shared/chat.ts). Also the model list and what's unlocked.
import { type Effort, modelCaller, modelParams } from "../../netlify/shared/caller.ts"
import { CHAT_ROUNDS, type ChatTarget, type Handover, LONG_ROUNDS, runChat } from "../../netlify/shared/chat.ts"
import { charBudget } from "../../netlify/shared/orchestrate.ts"
import { freeFallback, OWN_KEY_REFUSED, SITE_KEY_REFUSED } from "../../netlify/shared/proxy.ts"
import { describeCalls, note } from "../../netlify/shared/toolloop.ts"
import type { ChatMessage } from "./history"
import { followJob, restartEvents, startJob } from "./jobs"
import { AUTO_MODEL, contextWindow, DEFAULT_MODELS, filterOpenRouterModels, modelLabel, type OpenRouterModel, uptimeOf } from "./models"
import { ownKeyRefused, setOwnKeyState } from "./route"
import { effortFor, isAuto, type Level, pickModels } from "./router"
import { hasImages, visionModel } from "./routing"
import { toolSpecs } from "./chattools"
import { fixIt, isFault, programIn } from "./proof"
import { type DeviceResult, runProgram, runTool, type ToolContext } from "./toolrun"
import type { ModelInfo, ModelRef, ReplyProgress, Steps, StreamEvents, StreamResult } from "./types"

export interface Credentials {
  openrouterKey: string
  /** This device's pass for paid models on the site's key (Settings → passcode). */
  sitePass?: string
  /** Run replies on the server when the caller can pick them up again (default on). */
  background?: boolean
}

/** Lets a caller save the id of a reply running on the server, to pick it up again later. */
export interface JobHooks {
  started(id: string): void
}

const PLACEHOLDER_KEY = "set-on-server"

/** The key saved on this device, unless OpenRouter has refused it. */
const ownKey = (c: Credentials) => (ownKeyRefused() ? "" : c.openrouterKey.trim())

/** This device's own key, or its pass for the site's; the proxy uses the site's key when there's neither. */
export function authHeaders(c: Credentials) {
  const own = ownKey(c)
  return { authorization: `Bearer ${own || PLACEHOLDER_KEY}`, ...(!own && c.sitePass ? { "x-site-pass": c.sitePass } : {}) }
}

// The last model list loaded, to tell what each model can do.
let listed: ModelInfo[] = DEFAULT_MODELS
/** The load going on now, or the last one. */
let loading: Promise<unknown> = Promise.resolve()
let healthAt = 0

const LIST_PATIENCE_MS = 3_000
const HEALTH_PATIENCE_MS = 2_500
const HEALTH_LASTS_MS = 20 * 60_000
const MOST_HEALTH_CHECKS = 16

/**
 * Waits for the model list, though not for long: a message sent the moment the app opens would
 * otherwise go to whatever the built-in list names.
 */
export async function listReady() {
  if (healthAt && Date.now() - healthAt > HEALTH_LASTS_MS) void checkHealth()
  await Promise.race([loading, new Promise((r) => setTimeout(r, LIST_PATIENCE_MS))])
}

/** Notes how well the free models are working, from OpenRouter's public pages. (Asked directly: it needs no key and costs nothing.) */
async function checkHealth() {
  healthAt = Date.now()
  const asked = listed.filter((m) => !m.paid && !isAuto(m.id) && !m.id.startsWith("~")).slice(0, MOST_HEALTH_CHECKS)
  const found = new Map(
    await Promise.all(
      asked.map(async (m) => {
        const page = await fetch(`https://openrouter.ai/api/v1/models/${m.id}/endpoints`, { signal: AbortSignal.timeout(HEALTH_PATIENCE_MS) })
          .then((res) => (res.ok ? (res.json() as Promise<unknown>) : undefined))
          .catch(() => undefined)
        return [m.id, uptimeOf(page)] as const
      }),
    ),
  )
  listed = listed.map((m) => (found.get(m.id) === undefined ? m : { ...m, up: found.get(m.id) }))
}

/** Whether a model the user picked can use tools (the app only picks ones that can). */
export const canUseTools = (model: ModelRef) => isAuto(model.id) || listed.find((m) => m.id === model.id)?.tools !== false

/** Tokens the models for a choice can take in: the smallest of them, since any may answer. */
export function windowOf(model: ModelRef, level: Level = "normal") {
  if (!isAuto(model.id)) return contextWindow(model.id)
  const sizes = pickModels(model.id, level, {}, listed).flatMap((id) => (id === AUTO_MODEL ? [] : (contextWindow(id) ?? [])))
  return sizes.length ? Math.min(...sizes) : contextWindow(model.id)
}

export interface Choice {
  models: string[]
  effort?: Effort
  /** Said under the reply when another model had to stand in. */
  notice?: string
}

/** Turns what the user picked into the models to ask, first choice first, and how hard they should think. */
export function chooseModels(model: ModelRef, level: Level, needs: { tools?: boolean; vision?: boolean; tokens?: number }): Choice {
  if (isAuto(model.id)) {
    const models = pickModels(model.id, level, needs, listed)
    return { models, effort: effortFor(level, models[0], listed) }
  }
  // A picture sent to a model that can't see would fail ("no endpoints support image input"),
  // so that message goes to one that can, and the reply says so.
  const swap = needs.vision ? visionModel(model, listed, AUTO_MODEL) : undefined
  const id = (swap ?? model).id
  return {
    models: freeFallback(id).models ?? [id],
    effort: effortFor(level, id, listed),
    ...(swap ? { notice: `${modelLabel(model, listed)} can't see pictures, so ${modelLabel(swap, listed)} answered this one.` } : {}),
  }
}

/** The HTTP status of a failed request, wherever it was made (JobError, ApiError or ModelError). */
function statusOf(e: unknown) {
  const x = e as { status?: unknown; code?: unknown } | null | undefined
  return x?.status ?? x?.code
}

/**
 * Runs something that needs a key. If OpenRouter refuses the one saved on this device (it was
 * deleted, say), that key is set aside and it's run again with the site's: a stale key
 * shouldn't stop what would work without it.
 */
export async function withKey<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (e) {
    if (statusOf(e) !== 401 || !(e instanceof Error) || !e.message.includes(OWN_KEY_REFUSED)) throw e
    setOwnKeyState("refused")
    return run()
  }
}

/** Said under the reply during which a refused key was set aside. */
const KEY_SET_ASIDE = "OpenRouter refused the key saved on this device, so this used the site's. Replace yours, or clear it, in Settings."

let checkedKey = ""
/** Asks OpenRouter whether the key saved on this device works. Costs nothing. */
export async function checkOwnKey(c: Credentials) {
  const key = c.openrouterKey.trim()
  if (key !== checkedKey) setOwnKeyState("unchecked")
  checkedKey = key
  if (!key.startsWith("sk-or-")) return
  // A key already known to be bad stays set aside while it's looked at again.
  if (!ownKeyRefused()) setOwnKeyState("checking")
  const res = await fetch("/api/openrouter/v1/key", { headers: { authorization: `Bearer ${key}` } }).catch(() => undefined)
  if (key !== checkedKey) return
  if (res?.ok) setOwnKeyState("works")
  else if (res?.status === 401) setOwnKeyState("refused")
  // Offline, or OpenRouter is having trouble: that says nothing about the key.
  else if (!ownKeyRefused()) setOwnKeyState("unchecked")
}

/** Where and with which keys a reply can run on the server, unless background replies are off (see jobs.ts). */
export function serverTarget(c: Credentials) {
  if (c.background === false) return undefined
  return { where: { provider: "openrouter" as const }, secrets: { openrouterKey: ownKey(c) || undefined, sitePass: c.sitePass || undefined } }
}

/** One stretch of an answer: everything the model does before it's finished or needs this device. */
export interface Stretch {
  messages: unknown[]
  models: string[]
  effort?: Effort
  /** Names of tools the model may use (chattools.ts). */
  tools?: string[]
  check?: boolean
  /** A job with several stages, which needs more goes with the tools. */
  long?: boolean
  /** A tool it has to use before its answer counts. */
  first?: string
  search?: boolean
}

interface StretchRequest extends Stretch {
  credentials: Credentials
  signal: AbortSignal
  events: StreamEvents
  job?: JobHooks
}

/** Runs one stretch, on the server if it can. */
async function stretch(req: StretchRequest): Promise<StreamResult & { handover?: Handover }> {
  const [model, ...others] = req.models
  const tools = toolSpecs(req.tools ?? [])
  const context = contextWindow(model)
  const target = req.job && serverTarget(req.credentials)
  if (target) {
    const id = await startJob(
      {
        input: {
          ...target.where,
          model,
          ...(others.length ? { models: req.models } : {}),
          messages: req.messages,
          ...(req.effort ? { effort: req.effort } : {}),
          ...(tools.length ? { tools } : {}),
          ...(req.check ? { check: true } : {}),
          ...(req.long ? { long: true } : {}),
          ...(req.first ? { first: req.first } : {}),
          ...(req.search ? { search: true } : {}),
          ...(context ? { context } : {}),
        },
        secrets: target.secrets,
      },
      req.signal,
    )
    if (id) {
      req.job!.started(id)
      return followJob(id, req.events, req.signal)
    }
  }
  return here(req)
}

/** The same work from the app itself, streamed through the proxy. */
async function here(req: StretchRequest): Promise<StreamResult & { handover?: Handover }> {
  const [model, ...others] = req.models
  const into: ChatTarget = { text: "", thinking: "" }
  const sent = { text: 0, thinking: 0, rev: 0, served: "" }
  // Passes on what's new since last time.
  const show = async () => {
    if ((into.rev ?? 0) !== sent.rev) {
      sent.rev = into.rev ?? 0
      sent.text = 0
      req.events.restart?.()
    }
    if (into.servedBy && into.servedBy !== sent.served) req.events.servedBy((sent.served = into.servedBy))
    if (into.thinking.length > sent.thinking) req.events.thinking(into.thinking.slice(sent.thinking))
    if (into.text.length > sent.text) req.events.text(into.text.slice(sent.text))
    sent.thinking = into.thinking.length
    sent.text = into.text.length
    req.events.steps?.({ doing: into.doing, activity: into.activity, sources: into.sources, checking: !!into.checking })
  }
  const call = modelCaller({
    post: (body) => fetch("/api/openrouter/v1/chat/completions", { method: "POST", headers: { ...authHeaders(req.credentials), "content-type": "application/json", accept: "text/event-stream" }, body: JSON.stringify(body), signal: req.signal }),
    params: modelParams(model, others, req.effort),
    search: req.search,
    signal: req.signal,
    progress: show,
    patience: 8,
  })
  // Tools are handed over to be used by reply(), just as they are by the server.
  const handover = await runChat({ messages: req.messages, tools: toolSpecs(req.tools ?? []), check: req.check, long: req.long, first: req.first, budget: charBudget(contextWindow(model)) }, into, { call, changed: show, use: async () => undefined })
  await show()
  return { notice: into.notice, ...(handover ? { handover } : {}) }
}

/** How often broken code in an answer is sent back, and how often one run may be started again after the app closed. */
const MOST_FIXES = 2
const MOST_TRIES = 3
/** Seconds to wait, each time, when the AI is busy partway through some work: free models often are. */
const BUSY_WAITS = [15, 30, 45]

/** Whether it's worth asking again in a while. */
function isBusy(error: unknown) {
  const status = Number(statusOf(error) ?? 0)
  const message = error instanceof Error ? error.message : ""
  return (status === 429 && !/per.?day|daily/i.test(message)) || [500, 502, 503, 504].includes(status) || /couldn't reach openrouter/i.test(message)
}

const pause = (seconds: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const stop = () => (clearTimeout(timer), reject(signal.reason))
    const timer = setTimeout(() => (signal.removeEventListener("abort", stop), resolve()), seconds * 1000)
    if (signal.aborted) stop()
    else signal.addEventListener("abort", stop, { once: true })
  })

export interface ReplyRequest extends Stretch {
  credentials: Credentials
  signal: AbortSignal
  events: StreamEvents
  job?: JobHooks
  context: ToolContext
  /** Where to go on from, when the app closed partway, and a job that was running for it. */
  progress?: ReplyProgress
  resume?: { job: string; clear(): void }
  /** The answer as it stands, for its code to be tried out. */
  answer?(): string
  /** A page of the project that this reply wrote or changed, to be tried out if the AI didn't. */
  page?(): { language: "html"; path: string; project: string } | undefined
  /** Called with how far it's got whenever that changes, to be saved. */
  keep?(progress: ReplyProgress): void
}

/** A chat reply: stretches of work by the model, with this device looking things up in between. */
export async function reply(req: ReplyRequest): Promise<StreamResult> {
  const refused = ownKeyRefused()
  let { resume } = req
  let at: ReplyProgress = req.progress ?? { trail: [], activity: [], sources: [] }
  // Each stretch reports its own steps; they're shown after the ones from before it.
  let shown = { activity: at.activity, sources: at.sources }
  const steps = (s: Steps) => {
    shown = { activity: [...at.activity, ...(s.activity ?? [])], sources: [...at.sources, ...(s.sources ?? []).filter((x) => !at.sources.some((y) => y.url === x.url))] }
    req.events.steps?.({ ...shown, runs: at.runs, doing: s.doing, checking: s.checking })
  }
  const events: StreamEvents = { ...req.events, steps }

  /** Runs the program in a finished answer, if the AI didn't. Gives where to go on from when it has to be fixed. */
  const proved = async (): Promise<ReplyProgress | undefined> => {
    if (!req.tools?.includes("run_code") || !req.answer) return undefined
    const answer = req.answer()
    const program = programIn(answer) ?? req.page?.()
    // Already run by the AI, just as it is here.
    if (!program || at.runs?.some((r) => ("code" in program ? r.ok && r.code?.trim() === program.code.trim() : r.language === "html" && r.project === program.project))) return undefined
    steps({ doing: [`Trying out the ${program.language === "html" ? "page" : "code"}`] })
    const r = await runProgram(program, { ...req.context, now: (text) => steps({ doing: [text] }) })
    const fault = isFault(r.outcome)
    if (fault || r.outcome.ok) {
      at = { ...at, activity: [...shown.activity, r.did], sources: shown.sources, runs: [...(at.runs ?? []), r.record] }
      steps({})
    } else steps({})
    if (!fault || (at.fixes ?? 0) >= MOST_FIXES) return undefined
    return { ...at, trail: [...at.trail, { role: "assistant", content: answer }, { role: "user", content: fixIt(r.told) }], fixes: (at.fixes ?? 0) + 1 }
  }

  let waits = 0
  // The model's own limits end this; the count here only guards against a fault.
  for (let i = 0; i <= (req.long ? LONG_ROUNDS : CHAT_ROUNDS) + 2 + MOST_FIXES + BUSY_WAITS.length; i++) {
    if (!at.handover) {
      let result: StreamResult & { handover?: Handover }
      try {
        result = await withKey((): Promise<StreamResult & { handover?: Handover }> => {
          const running = resume
          resume = undefined
          return running ? followJob(running.job, restartEvents(events, running.clear), req.signal) : stretch({ ...req, events, messages: [...req.messages, ...at.trail] })
        })
      } catch (e) {
        const { trail } = e as { trail?: unknown[] }
        if (trail?.length) {
          at = { ...at, ...shown, trail: [...at.trail, ...trail] }
          req.keep?.(at)
        }
        // Nothing done yet: one more go. Partway through some work: worth waiting longer for.
        if (!isBusy(e) || waits >= (at.trail.length ? BUSY_WAITS.length : 1)) throw e
        const wait = BUSY_WAITS[waits++]
        steps({ doing: [`The AI is busy just now: trying again in ${wait} seconds`] })
        await pause(wait, req.signal)
        events.restart?.()
        steps({})
        continue
      }
      if (!result.handover) {
        const again = await proved()
        if (!again) return { notice: together(result.notice, !refused && ownKeyRefused() && KEY_SET_ASIDE) }
        at = again
        req.keep?.(at)
        events.restart?.()
        steps({})
        continue
      }
      at = { ...at, ...shown, handover: result.handover }
    }
    // Counted before they start: if one brings the app down, it isn't tried for ever.
    const { calls, messages, tries = 0 } = at.handover!
    at = { ...at, handover: { ...at.handover!, tries: tries + 1 } }
    req.keep?.(at)
    const doing = calls.map((c) => describeCalls([c])[0])
    const showDoing = () => steps({ doing: [...new Set(doing)] })
    showDoing()
    const found = await Promise.all(
      calls.map(async (c, i) => {
        if (c.name === "run_code" && tries >= MOST_TRIES) return { id: c.id, result: { text: "Error: the app was closed or stopped each time this ran, so it wasn't run again. Give your answer without it, and say the code hasn't been tested." } as DeviceResult }
        const now = (text: string) => {
          doing[i] = text
          showDoing()
        }
        return { id: c.id, result: await runTool(c, argsOf(c.args), { ...req.context, now, callId: `${at.trail.length}.${i} ${c.id}` }) }
      }),
    )
    const did = { text: "", activity: [...at.activity], sources: [...at.sources] }
    for (const f of found) note(did, f.result)
    const runs = [...(at.runs ?? []), ...found.flatMap((f) => f.result.run ?? [])]
    at = { trail: [...at.trail, ...messages, ...found.map((f) => ({ role: "tool", tool_call_id: f.id, content: f.result.text }))], activity: did.activity, sources: did.sources, ...(runs.length ? { runs } : {}), ...(at.fixes ? { fixes: at.fixes } : {}) }
    req.keep?.(at)
    events.restart?.()
    steps({})
  }
  throw new Error("The assistant kept looking things up without answering. Try asking again, or pick another model.")
}

/** A call's arguments. They were checked before it was handed over, so there's nothing to explain here. */
function argsOf(json: string): Record<string, unknown> {
  try {
    return JSON.parse(json || "{}") as Record<string, unknown>
  } catch {
    return {}
  }
}

const together = (...notes: (string | false | undefined)[]) => notes.filter(Boolean).join(" ") || undefined

interface ChatRequest {
  messages: ChatMessage[]
  model: ModelRef
  credentials: Credentials
  signal: AbortSignal
  events: StreamEvents
  /** How much thought it needs (router.ts). */
  level: Level
  job?: JobHooks
}

/**
 * Streams one answer, with no tools. With `job` hooks it runs on the server when it can, so it
 * finishes even if the app closes; the caller saves the id and calls `resumeChat` later.
 */
export async function streamChat(req: ChatRequest): Promise<StreamResult> {
  const refused = ownKeyRefused()
  await listReady()
  const { models, effort, notice } = chooseModels(req.model, req.level, { vision: hasImages(req.messages) })
  const result = await withKey(() => stretch({ messages: req.messages, models, effort, credentials: req.credentials, signal: req.signal, events: req.events, job: req.job }))
  return { notice: together(notice, result.notice, !refused && ownKeyRefused() && KEY_SET_ASIDE) }
}

/**
 * Picks up a reply that was running on the server (after the app was closed, say). It comes
 * from the start again, so `clear` is called to drop the partial copy first.
 */
export function resumeChat(id: string, _credentials: Credentials, events: StreamEvents, signal: AbortSignal, clear: () => void): Promise<StreamResult> {
  return followJob(id, restartEvents(events, clear), signal)
}

/** OpenRouter's full model list from the last load, including image and audio models. */
export let lastOpenRouterModels: OpenRouterModel[] = []

/** Whether these are the user's own OpenRouter key, which can pay for any model. */
export const ownOpenRouterKey = (c?: Credentials) => !ownKeyRefused() && !!c?.openrouterKey?.trim().startsWith("sk-or-")

/** Whether paid models can be used: the user's own key, or the site's key unlocked with the passcode. */
export const paidModels = (c?: Credentials) => ownOpenRouterKey(c) || !!c?.sitePass

/**
 * OpenRouter's chat models from its live list (needs no key): the free ones, and every other
 * one too when paid models are allowed.
 */
export function listModels(credentials?: Credentials): Promise<ModelInfo[]> {
  const list = (async () => {
    const res = await fetch("/api/openrouter/v1/models")
    if (!res.ok) throw new Error(`Model list failed: ${res.status}`)
    const body = (await res.json()) as { data: OpenRouterModel[] }
    lastOpenRouterModels = body.data
    const models = filterOpenRouterModels(body.data, paidModels(credentials))
    if (models.length) listed = models
    return models
  })()
  // The list can be shown straight away; choosing from it waits to hear which ones are working.
  loading = list.then(checkHealth).catch(() => {})
  return list
}

/**
 * What the site has set on Netlify: an OpenRouter key and a passcode for paid models; and
 * whether this device's pass (if any) is still good.
 */
export async function serverStatus(sitePass?: string) {
  try {
    const res = await fetch("/api/status", { headers: sitePass ? { "x-site-pass": sitePass } : {} })
    if (res.ok) {
      const body = (await res.json()) as { serverKey?: boolean; passcode?: boolean; paidUnlocked?: boolean; search?: boolean; email?: boolean; emailFrom?: string; emailNeeds?: string }
      return { serverKey: !!body.serverKey, passcode: !!body.passcode, paidUnlocked: body.paidUnlocked === true, search: body.search === true, email: body.email === true, emailFrom: body.emailFrom, emailNeeds: body.emailNeeds, known: true }
    }
  } catch {
    // Offline: only keys entered in the app count.
  }
  return { serverKey: false, passcode: false, paidUnlocked: false, search: false, email: false, emailFrom: undefined, emailNeeds: undefined, known: false }
}

/** Swaps the owner's passcode for this device's pass; throws with the server's reason. */
export async function unlockPaid(passcode: string) {
  const res = await fetch("/api/unlock", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ passcode }) })
  const body = (await res.json().catch(() => ({}))) as { pass?: string; error?: { message?: string } }
  if (!res.ok || !body.pass) throw new Error(body.error?.message ?? `Couldn't unlock (${res.status}).`)
  return body.pass
}

const OWN_KEY_HELP = "OpenRouter refused the key saved on this device: it may have been deleted or mistyped. Replace it, or clear it, in Settings → Your own OpenRouter key."

export function errorMessage(error: unknown) {
  const message = error instanceof Error ? error.message : String(error)
  const status = statusOf(error)
  if (status === 401) {
    if (message.includes(OWN_KEY_REFUSED)) return OWN_KEY_HELP
    if (message.includes(SITE_KEY_REFUSED)) {
      const ends = message.match(/ends in "(\w+)"/)?.[1]
      return `OpenRouter refused this site's own key${ends ? `, the one ending in ${ends}` : ""}. If you've already put a newer key in OPENROUTER_API_KEY on Netlify, deploy the site again so it's used (Deploys → Trigger deploy). If not, create one at openrouter.ai, put it there and deploy. Until then, you can add a key in Settings.`
    }
    // The site has no key to fall back on either.
    return ownKeyRefused() ? OWN_KEY_HELP : message
  }
  if (status === 403 && ownKeyRefused() && /free models|paid/i.test(message)) return "OpenRouter refused the key saved on this device, and the site's own key only covers free models. Put a working key in Settings, or pick a free model."
  if (status === 402 || /insufficient credits|more credits/i.test(message)) return "That model needs credit on the OpenRouter account. Add some at openrouter.ai → Credits, or pick a free model."
  if (status === 429) {
    if (/per.?day|daily/i.test(message)) return "Today's free messages are used up. OpenRouter allows 50 a day, or 1,000 once $10 of credit has been bought, and starts again at midnight UTC."
    if (/free/i.test(message)) return "That's the most free messages for one minute (about 20). Wait a minute and try again."
    return "The model is busy right now. Wait a minute and try again, or pick another model."
  }
  // Some free models are only offered to accounts that allow providers to use prompts.
  if (/data policy|privacy/i.test(message))
    return `${message} — To use free models, open openrouter.ai/settings/privacy and allow free model providers, or pick another model.`
  return message
}

export const isAbort = (error: unknown) => error instanceof DOMException && error.name === "AbortError"
