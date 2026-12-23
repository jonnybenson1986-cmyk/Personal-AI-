// Requests to OpenRouter's image, video and voice endpoints, through the site's proxy with
// this device's key or pass (chat goes through providers.ts).
import { authHeaders, errorMessage, withKey } from "./providers"
import { settings } from "./store"

const BASE = "/api/openrouter/v1"

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
  }
}

/** An answer to show the user for a failed request. */
function explain(status: number, message: string) {
  if (status === 402) return /in.flight|budget/i.test(message) ? "Too much is being made at once for the OpenRouter account's credit. Let the others finish, then try again." : "The OpenRouter account needs more credit for this. Add some at openrouter.ai → Credits."
  if (status === 429) return "Too many requests right now. Wait a minute and try again."
  if (status === 413) return "That's too large to send. Use smaller or fewer pictures."
  if (status >= 500 && /^(<|\s*$|Request failed)/.test(message)) return "OpenRouter had a problem with this. Try again, or pick another model."
  return message
}

async function failure(res: Response) {
  const text = await res.text().catch(() => "")
  let message = `Request failed (${res.status})`
  try {
    const body = JSON.parse(text) as { error?: { message?: string } | string; message?: string }
    message = (typeof body.error === "string" ? body.error : body.error?.message) ?? body.message ?? message
  } catch {
    // Not JSON (an error page): the status says more than the markup.
  }
  return new ApiError(explain(res.status, message), res.status)
}

/** Sends a request with whichever key works (see withKey). */
const send = (path: string, init: RequestInit & { headers?: Record<string, string> }) =>
  withKey(async () => {
    const res = await fetch(BASE + path, { ...init, headers: { ...authHeaders(settings), ...init.headers } })
    if (!res.ok) throw await failure(res)
    return res
  })

export async function getJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  return (await (await send(path, { signal, cache: "no-store" })).json()) as T
}

/** The body of a POST, still to be read: JSON (postJson) or sound. */
export const post = (path: string, body: unknown, signal?: AbortSignal) => send(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal })

export const postJson = <T>(path: string, body: unknown, signal?: AbortSignal) => withKey(() => postOnce<T>(path, body, signal))

async function postOnce<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
  const res = await post(path, body, signal)
  const json = (await res.json().catch(() => {
    throw new ApiError("The answer was cut off. Try again.", 502)
  })) as T & { error?: { message?: string; status?: number } }
  // A slow request that failed comes back as 200 with the error inside (see `patient` in proxy.ts).
  if (json?.error?.message) throw new ApiError(explain(json.error.status ?? 502, json.error.message), json.error.status ?? 502)
  return json
}

/** Downloads a file, saying how far it's got (0 to 1) when the size is known. */
export async function getBlob(path: string, signal?: AbortSignal, progress?: (part: number) => void): Promise<Blob> {
  const res = await send(path, { signal })
  const total = Number(res.headers.get("content-length")) || 0
  const type = res.headers.get("content-type") ?? ""
  if (!res.body || !progress || !total) return res.blob()
  const parts: Uint8Array<ArrayBuffer>[] = []
  let size = 0
  const reader = res.body.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    parts.push(value)
    size += value.length
    progress(Math.min(1, size / total))
  }
  if (size < total) throw new ApiError("The download was cut off. Try again.", 502)
  return new Blob(parts, { type })
}

/** What to tell the user about a failure. Ones about keys and what they cover are explained in one place. */
export const reason = (e: unknown) => (e instanceof ApiError && e.status !== 401 && e.status !== 403 ? e.message : errorMessage(e))
