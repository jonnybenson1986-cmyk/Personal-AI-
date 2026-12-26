// Replies generated on the server (see netlify/shared/jobs.ts), so they finish even when the
// app is closed. Starting one returns an id the caller saves; following it reads the progress
// and turns it into the same text/thinking events a live stream gives.
import type { Effort } from "../../netlify/shared/caller.ts"
import type { Handover } from "../../netlify/shared/chat.ts"
import type { TeamStep } from "../../netlify/shared/orchestrate.ts"
import type { Team } from "../../netlify/shared/team.ts"
import type { Source, ToolSpec } from "../../netlify/shared/toolloop.ts"
import type { StreamEvents, StreamResult } from "./types"

/** A failed job, with the upstream HTTP status when there was one. */
export class JobError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    /** Lookups the server finished before it went wrong. */
    readonly trail?: unknown[],
  ) {
    super(message)
  }
}

export interface JobStart {
  input: {
    provider: "openrouter"
    model: string
    models?: string[]
    messages: unknown[]
    effort?: Effort
    tools?: ToolSpec[]
    check?: boolean
    long?: boolean
    first?: string
    search?: boolean
    context?: number
    team?: Team
  }
  secrets: { openrouterKey?: string; sitePass?: string }
}

/** Where jobs are started: its own address, so the site can rate-limit starts per visitor. */
export const JOB_START = "/api/job-start"

/** Starts a job; undefined when this server can't run them (then the app streams directly). */
export async function startJob(req: JobStart, signal?: AbortSignal): Promise<string | undefined> {
  // The same key on a retry gets the job already started, so a lost answer doesn't run it twice.
  const payload = JSON.stringify({ ...req, idempotencyKey: crypto.randomUUID() })
  const post = () => fetch(JOB_START, { method: "POST", headers: { "content-type": "application/json" }, body: payload, signal })
  let res: Response
  try {
    res = await post().catch(async (e) => {
      if (signal?.aborted) throw e
      await new Promise((resolve) => setTimeout(resolve, 1000))
      return post()
    })
  } catch (e) {
    if (signal?.aborted) throw e
    return undefined
  }
  // No jobs endpoint (local dev), too large for it, or it couldn't start one.
  if ([404, 405, 413, 501, 502, 503].includes(res.status) || !res.headers.get("content-type")?.includes("json")) return undefined
  const body = (await res.json().catch(() => ({}))) as { id?: string; error?: { message?: string } }
  if (!res.ok || !body.id) throw new JobError(body.error?.message ?? `Couldn't start the reply (${res.status}).`, res.status)
  return body.id
}

interface Progress {
  status: "queued" | "running" | "done" | "error" | "stopped"
  text: string
  thinking: string
  textLength: number
  thinkingLength: number
  servedBy?: string
  notice?: string
  error?: string
  code?: number
  steps?: TeamStep[]
  memory?: string[]
  rev?: number
  doing?: string[]
  activity?: string[]
  sources?: Source[]
  checking?: boolean
  handover?: Handover
}

/**
 * Events for picking a reply up again: the server sends it from the start, so what the app
 * saved earlier is cleared, but only once something arrives (if the job is gone, it's kept).
 */
export function restartEvents(events: StreamEvents, clear: () => void): StreamEvents {
  let cleared = false
  const once = () => {
    if (!cleared) clear()
    cleared = true
  }
  return {
    text: (d) => (once(), events.text(d)),
    thinking: (d) => (once(), events.thinking(d)),
    servedBy: (m) => events.servedBy(m),
    restart: () => events.restart?.(),
    steps: (s) => events.steps?.(s),
  }
}

/** Abort reason for "stop watching, but let it finish on the server" (e.g. leaving a screen). */
export const DETACH = "detach"

const abortError = () => new DOMException("The reply was stopped.", "AbortError")

function sleep(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(abortError())
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", stop)
      resolve()
    }, ms)
    const stop = () => {
      clearTimeout(timer)
      reject(abortError())
    }
    signal.addEventListener("abort", stop, { once: true })
  })
}

const FORGET_AFTER_MS = 5000

/** How long a job may stay queued before it counts as lost. */
const QUEUE_LIMIT_MS = 2 * 60 * 1000

/**
 * Follows a job until it ends, passing new text on as events. Stopping (the signal) cancels
 * the job on the server. Network failures are retried, since the job carries on regardless.
 */
export async function followJob(id: string, events: StreamEvents, signal: AbortSignal, onSteps?: (steps: TeamStep[], memory?: string[]) => void): Promise<StreamResult & { handover?: Handover }> {
  let text = 0
  let thinking = 0
  let rev = 0
  let served: string | undefined
  let wait = 400
  const queuedSince = Date.now()
  const cancel = () => signal.reason !== DETACH && void fetch(`/api/jobs/${id}/cancel`, { method: "POST", keepalive: true }).catch(() => {})
  signal.addEventListener("abort", cancel, { once: true })
  // A finished reply is removed from the server a little later, once the app has saved it. If the
  // app closes first, it's still there to pick up next time (and is cleaned up after a day).
  const forget = () => setTimeout(() => void fetch(`/api/jobs/${id}`, { method: "DELETE", keepalive: true }).catch(() => {}), FORGET_AFTER_MS)
  try {
    for (;;) {
      if (signal.aborted) throw abortError()
      let res: Response | undefined
      try {
        res = await fetch(`/api/jobs/${id}?text=${text}&thinking=${thinking}&rev=${rev}`, { signal, cache: "no-store" })
      } catch (e) {
        if (signal.aborted) throw abortError()
        // Offline or a network blip: the job keeps going on the server, so try again soon.
        await sleep((wait = Math.min(wait * 2, 5000)), signal)
        continue
      }
      if (res.status === 404) throw new JobError("This reply is no longer on the server (replies are kept for a day).")
      if (!res.ok) {
        await sleep((wait = Math.min(wait * 2, 5000)), signal)
        continue
      }
      const p = (await res.json()) as Progress
      // A team's reports come whole each time (they're kept even if a later step fails).
      if (p.steps) onSteps?.(p.steps, p.memory)
      // A fallback, or a later part of the answer, can come from another model.
      if (p.servedBy && p.servedBy !== served) events.servedBy((served = p.servedBy))
      if (p.thinking) events.thinking(p.thinking)
      // The text was started again (after a lookup, or a correction): what came before goes.
      if ((p.rev ?? 0) !== rev) {
        rev = p.rev ?? 0
        events.restart?.()
      }
      events.steps?.({ doing: p.doing, activity: p.activity, sources: p.sources, checking: !!p.checking })
      if (p.text) events.text(p.text)
      text = p.textLength
      thinking = p.thinkingLength
      if (p.status === "done") {
        forget()
        return { notice: p.notice, handover: p.handover }
      }
      if (p.status === "error") {
        forget()
        throw new JobError(p.error ?? "The reply failed.", p.code, p.handover?.messages)
      }
      if (p.status === "stopped") {
        forget()
        throw abortError()
      }
      if (p.status === "queued" && Date.now() - queuedSince > QUEUE_LIMIT_MS) {
        forget()
        throw new JobError("The server didn't start this reply. Try again.")
      }
      wait = 600
      await sleep(wait, signal)
    }
  } finally {
    signal.removeEventListener("abort", cancel)
  }
}
