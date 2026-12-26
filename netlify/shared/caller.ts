// Asking a model for one answer, getting past the things that commonly go wrong: a busy
// provider, a model that's down or says nothing, or one that can't take tools or a set JSON
// shape. Shared by the background job and the app.
import { readStream, type StreamResult, type StreamTarget } from "./stream.ts"
import { ModelError, NO_ANSWER, type Shape, type ToolSpec } from "./toolloop.ts"

/** Upstream answers worth one more try before any text: busy, rate-limited, or briefly down. */
const RETRYABLE = new Set([408, 429, 500, 502, 503, 504])
/** Answers that no other model could get past either. */
const HOPELESS = new Set([401, 402, 403, 413])

export type Effort = "max" | "xhigh" | "high" | "medium" | "low" | "minimal" | "none"
export const EFFORTS: Effort[] = ["max", "xhigh", "high", "medium", "low", "minimal", "none"]

/** "Rate limit exceeded: free-models-per-day": used up until tomorrow, so there's no point asking again. */
const DAY_LIMIT = /per.?day|daily/i

/** OpenRouter tries at most this many models for one request. */
export const MAX_MODELS = 3

/** How a request names its model, the ones to fall back on, and how hard to think. */
export function modelParams(model: string, others: string[] = [], effort?: Effort) {
  const models = [...new Set([model, ...others])].slice(0, MAX_MODELS)
  return { model, ...(models.length > 1 ? { models } : {}), ...(effort ? { reasoning: { effort } } : {}) }
}

export interface CallerOptions {
  post(body: unknown): Promise<Response>
  params: { model: string; models?: string[]; reasoning?: unknown }
  /** Lets the model search the web, which OpenRouter does and bills for. */
  search?: boolean
  signal: AbortSignal
  progress(): Promise<void>
  /** The longest to wait when asked to slow down, in seconds. */
  patience: number
  retried?(): void
}

const WEB_SEARCH = { type: "openrouter:web_search", parameters: { max_results: 5, max_total_results: 10 } }

async function failure(res: Response) {
  const text = await res.text().catch(() => "")
  let message = text.slice(0, 500) || `Request failed (${res.status})`
  try {
    const body = JSON.parse(text) as { error?: { message?: string }; message?: string }
    message = body.error?.message ?? body.message ?? message
  } catch {
    // Not JSON: keep the text.
  }
  return new ModelError(message, res.status)
}

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const stop = () => (clearTimeout(timer), reject(signal.reason))
    const timer = setTimeout(() => (signal.removeEventListener("abort", stop), resolve()), ms)
    if (signal.aborted) stop()
    else signal.addEventListener("abort", stop, { once: true })
  })

/** Gives the function that asks for one answer, remembering what the model turned out not to take. */
export function modelCaller(o: CallerOptions) {
  let order = o.params.models ?? [o.params.model]
  let toolsWork = true
  let shapesWork = true
  let levelsWork = true
  let choosingWorks = true

  const send = async (body: unknown) => {
    const attempt = () =>
      o.post(body).catch((e: unknown) => {
        throw o.signal.aborted ? e : new ModelError("Couldn't reach OpenRouter. Try again in a minute.")
      })
    const res = await attempt()
    if (!RETRYABLE.has(res.status)) return res
    const fault = await failure(res)
    if (DAY_LIMIT.test(fault.message)) throw fault
    const header = res.headers.get("retry-after")
    const wait = header !== null && header.trim() !== "" && Number.isFinite(Number(header)) ? Math.min(o.patience, Number(header)) : 2
    await sleep(wait * 1000, o.signal)
    o.retried?.()
    return attempt()
  }

  /** "none" when it has to answer now; one tool by name when it has to use that first. */
  const choice = (mayCall: boolean | string) => (mayCall === false ? { tool_choice: "none" } : typeof mayCall === "string" && choosingWorks ? { tool_choice: { type: "function", function: { name: mayCall } } } : {})

  return async function call(messages: unknown[], into: StreamTarget, tools?: ToolSpec[], mayCall: boolean | string = true, shape?: Shape): Promise<StreamResult> {
    // Once for the first choice, and once more, with the next model first when there is one.
    for (let attempt = 0; ; ) {
      into.servedBy = undefined
      into.notice = undefined
      const offered = toolsWork ? [...(tools ?? []), ...(o.search && mayCall ? [WEB_SEARCH] : [])] : []
      const { reasoning, ...params } = o.params
      const body = {
        ...params,
        model: order[0],
        ...(order.length > 1 ? { models: order } : {}),
        ...(reasoning && levelsWork ? { reasoning } : {}),
        messages,
        stream: true,
        ...(offered.length ? { tools: offered, ...choice(mayCall) } : {}),
        ...(shape && shapesWork ? { response_format: { type: "json_schema", json_schema: { name: shape.name, strict: true, schema: shape.schema } } } : {}),
      }
      let fault: ModelError
      // A request turned down has been tried again already (see send); a reply that breaks off hasn't.
      let turnedDown = false
      try {
        const res = await send(body)
        if (res.ok && res.body) {
          const answer = await readStream(res.body, into, o.progress)
          // Nothing at all isn't an answer; the caller is told if it happens twice.
          if (into.text.trim() || answer.toolCalls.length || attempt) return answer
          fault = new ModelError(NO_ANSWER)
        } else {
          turnedDown = true
          fault = await failure(res)
          // The model may not take something that was asked of it: do without that.
          if (fault.code === 400 || fault.code === 404) {
            if (typeof mayCall === "string" && choosingWorks && /tool[ _]?choice/i.test(fault.message)) {
              choosingWorks = false
              continue
            }
            if (offered.length && /tool/i.test(fault.message)) {
              toolsWork = false
              continue
            }
            if (body.response_format && /response_format|json_schema|structured|schema/i.test(fault.message)) {
              shapesWork = false
              continue
            }
            if (body.reasoning && /reasoning|effort|thinking/i.test(fault.message)) {
              levelsWork = false
              continue
            }
          }
        }
      } catch (e) {
        if (!(e instanceof ModelError)) throw e
        fault = e
      }
      // Part of an answer is on screen: starting another would muddle the two.
      const again = attempt === 0 && !into.text.trim() && !HOPELESS.has(fault.code ?? 0) && !DAY_LIMIT.test(fault.message) && (order.length > 1 || !turnedDown)
      if (!again) throw fault
      attempt++
      if (order.length > 1) order = [...order.slice(1), order[0]]
    }
  }
}
