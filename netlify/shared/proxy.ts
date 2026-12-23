// The edge proxy between the app and OpenRouter: the app sends its requests here. A key the user entered in the app is passed straight through. The site's own key
// (OPENROUTER_API_KEY) is only ever used for free models, so it can't run up a bill.

export interface Upstream {
  /** Public prefix the edge function is mounted on. */
  prefix: string
  origin: string
  /** Paths (after the prefix) this proxy is willing to forward, keyed by method. */
  allow: Record<string, RegExp[]>
  /** Paths that work without any key. */
  open: RegExp[]
  /** Request headers copied from the browser to the upstream. */
  forward: string[]
  keyEnv: string
  /**
   * Paths that read or start work belonging to the key's own account (media jobs and their
   * results): only for the user's own key, or the site's key on an unlocked device.
   */
  owner?: RegExp[]
  /** Paths about the key itself: only ever for the user's own, since the site's is nobody else's business. */
  own?: RegExp[]
  /** JSON answers that can take longer than Netlify waits for a response to start (see `patient`). */
  slow?: RegExp[]
}

/** What the app sends when it has no key of its own and relies on the server's. */
export const PLACEHOLDER_KEY = "set-on-server"

const RESPONSE_HEADERS = ["content-type", "retry-after", "x-ratelimit-limit", "x-ratelimit-remaining", "x-ratelimit-reset", "cache-control"]

export function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  })
}

/** Free models end in ":free"; openrouter/free routes to one of them. */
export function isFreeModel(id: unknown) {
  return typeof id === "string" && (id.endsWith(":free") || id === "openrouter/free")
}

/**
 * OpenRouter's fallback list for a chosen free model: if it's busy, rate-limited or down,
 * OpenRouter tries its free router instead of failing (the `models` parameter).
 */
export function freeFallback(model: string): { models?: string[] } {
  return isFreeModel(model) && model !== "openrouter/free" ? { models: [model, "openrouter/free"] } : {}
}

/** A reason to refuse a request, with the HTTP status for it. */
export interface Refusal {
  status: number
  message: string
}

/** Chat requests with pictures are the largest; anything bigger is refused before it's read. */
export const MAX_BODY_BYTES = 8 * 1024 * 1024

/**
 * Extras OpenRouter bills for even when the model is free: plugins and its own server tools
 * (web search and the like), and PDFs, which it reads with a paid engine. The app's own tools
 * are plain functions, which cost nothing.
 */
export function billedExtra(request: Record<string, unknown>): string | undefined {
  if (request.plugins !== undefined || request.web_search_options !== undefined || request.preset !== undefined) return "The site's key can't use paid plugins."
  if (request.tools !== undefined && (!Array.isArray(request.tools) || request.tools.some((t) => (t as { type?: unknown } | null)?.type !== "function")))
    return "The site's key can't use paid tools."
  const messages = Array.isArray(request.messages) ? (request.messages as { content?: unknown }[]) : []
  if (messages.some((m) => Array.isArray(m?.content) && m.content.some((p: { type?: unknown } | null) => p?.type === "file")))
    return "The site's key can't read attached documents, because that's a paid feature."
  return undefined
}

/**
 * Why a request may not use the site's key, if it may not. Malformed JSON is the caller's
 * error (400); a valid request for a paid model or plugin is refused (403).
 */
export function paidFeature(body: ArrayBuffer): Refusal | undefined {
  let request: Record<string, unknown>
  try {
    request = JSON.parse(new TextDecoder().decode(body))
  } catch {
    return { status: 400, message: "Invalid request: the body isn't valid JSON." }
  }
  if (!request || typeof request !== "object" || Array.isArray(request)) return { status: 400, message: "Invalid request: expected a JSON object." }
  if (!isFreeModel(request.model)) return { status: 403, message: "The site's key only works with free models." }
  if (request.models !== undefined && (!Array.isArray(request.models) || !request.models.every(isFreeModel)))
    return { status: 403, message: "The site's key only works with free models." }
  const extra = billedExtra(request)
  return extra ? { status: 403, message: extra } : undefined
}

function userKey(req: Request) {
  const key = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "")
  return key && key !== PLACEHOLDER_KEY && key.startsWith("sk-or-") ? key : undefined
}

/** What the app is told when OpenRouter doesn't accept a key: which one, so it can use the other. */
export const OWN_KEY_REFUSED = "OpenRouter refused your own key."
export const SITE_KEY_REFUSED = "OpenRouter refused the site's key."

/**
 * The site's key as set on Netlify, picked out from anything copied along with it: spaces, line
 * breaks, quotes, or the "OPENROUTER_API_KEY=" in front.
 */
export function siteKey(env: (name: string) => string | undefined, name = "OPENROUTER_API_KEY") {
  const value = env(name)
  return (value?.match(/sk-or-[\w-]+/)?.[0] ?? value?.trim()) || undefined
}

/**
 * Names the key in OpenRouter's own answer to a bad one, which only says "User not found". For
 * the site's, its last characters are given too, so its owner can tell whether a new key has
 * gone live. (A key that's been refused opens nothing, so they give nothing away.)
 */
export const whoseKey = (own: boolean, key = "") => (res: Response) => {
  if (res.status !== 401) return res
  void res.body?.cancel().catch(() => {})
  const site = `${SITE_KEY_REFUSED}${/^sk-or-.{20,}/.test(key) ? ` It ends in "${key.slice(-4)}".` : ""}`
  return json(401, { error: { message: own ? OWN_KEY_REFUSED : site } })
}

/** `unlocked`: the owner's passcode was entered on this device (passcode.ts), so the site's key may pay for any model. */
export async function proxy(req: Request, upstream: Upstream, env: (name: string) => string | undefined, unlocked = false) {
  const url = new URL(req.url)
  const path = url.pathname.slice(upstream.prefix.length)
  const rules = upstream.allow[req.method] ?? []
  if (!rules.some((rule) => rule.test(path))) return json(404, { error: { message: `Not allowed: ${req.method} ${path}` } })

  // Refuse oversized bodies from the declared length, before reading them into memory.
  const declared = Number(req.headers.get("content-length") ?? 0)
  if (declared > MAX_BODY_BYTES) return json(413, { error: { message: "That's too much to send in one message." } })
  const body = req.method === "GET" || req.method === "HEAD" ? undefined : await req.arrayBuffer()
  if (body && body.byteLength > MAX_BODY_BYTES) return json(413, { error: { message: "That's too much to send in one message." } })
  let key = userKey(req)
  const own = !!key
  if (!key && upstream.own?.some((rule) => rule.test(path))) return json(403, { error: { message: "This only works with your own OpenRouter key." } })
  if (!key && !upstream.open.some((rule) => rule.test(path))) {
    key = siteKey(env, upstream.keyEnv)
    if (!key) return json(401, { error: { message: "Add your free OpenRouter key in Settings to start chatting." } })
    if (!unlocked && upstream.owner?.some((rule) => rule.test(path))) return json(403, { error: { message: "This needs paid models unlocked on this device (Settings → AI)." } })
    const refused = !unlocked && body && paidFeature(body)
    if (refused) return json(refused.status, { error: { message: refused.message } })
  }

  const headers = new Headers({ "http-referer": url.origin, "x-openrouter-title": "Jonny's AI project" })
  if (key) headers.set("authorization", `Bearer ${key}`)
  for (const name of upstream.forward) {
    const value = req.headers.get(name)
    if (value) headers.set(name, value)
  }

  const named = whoseKey(own, key)
  const image = path.match(IMAGE_CONTENT)
  if (image) return imageContent(`${upstream.origin}/v1/images/jobs/${image[1]}`, Number(url.searchParams.get("index")) || 0, headers, req.signal, named)

  const send = fetch(upstream.origin + path + url.search, { method: req.method, headers, body, signal: req.signal }).then(named)
  if (upstream.slow?.some((rule) => rule.test(path))) return patient(send)
  return passOn(await send)
}

/** The upstream answer with only the headers the app needs. */
function passOn(res: Response) {
  // fetch has already decoded the body, so content-encoding/length must not be passed on.
  const out = new Headers({ "cache-control": "no-store" })
  for (const name of RESPONSE_HEADERS) {
    const value = res.headers.get(name)
    if (value) out.set(name, value)
  }
  // A download that wasn't compressed keeps its size, so the app can show progress.
  const length = res.headers.get("content-length")
  if (length && !res.headers.get("content-encoding") && /^(video|image|audio)\//.test(res.headers.get("content-type") ?? "")) out.set("content-length", length)
  return new Response(res.body, { status: res.status, headers: out })
}

/**
 * Netlify gives up on an edge function that hasn't started answering within 40 seconds, and an
 * image can take longer than that. If the answer is slow, this starts a 200 response and keeps
 * it open with spaces (which JSON allows before the value) until the answer arrives. A failure
 * by then can't change the status, so it's in the body: {error: {message, status}}.
 */
export async function patient(send: Promise<Response>, waitMs = 20_000, beatMs = 5_000) {
  let timer: ReturnType<typeof setTimeout> | undefined
  const waited = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), waitMs)
  })
  const early = await Promise.race([send, waited]).finally(() => clearTimeout(timer))
  if (early) return passOn(early)
  const encoder = new TextEncoder()
  let open = true
  const stream = new ReadableStream<Uint8Array>({
    async start(c) {
      const put = (bytes: Uint8Array) => open && c.enqueue(bytes)
      const beat = setInterval(() => put(encoder.encode(" ")), beatMs)
      try {
        const res = await send
        if (res.ok && res.body) {
          clearInterval(beat)
          for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) put(chunk)
        } else {
          const text = await res.text().catch(() => "")
          let message = text.slice(0, 500) || `Request failed (${res.status})`
          try {
            message = JSON.parse(text)?.error?.message ?? message
          } catch {
            // Not JSON: keep the text.
          }
          put(encoder.encode(JSON.stringify({ error: { message, status: res.status } })))
        }
      } catch {
        put(encoder.encode(JSON.stringify({ error: { message: "The connection to OpenRouter was lost.", status: 502 } })))
      } finally {
        clearInterval(beat)
        if (open) c.close()
        open = false
      }
    },
    cancel() {
      open = false
    },
  })
  return new Response(stream, { status: 200, headers: { "content-type": "application/json", "cache-control": "no-store" } })
}

const IMAGE_CONTENT = /^\/v1\/images\/jobs\/([\w-]{4,200})\/content$/

/** Where OpenRouter keeps generated pictures; nothing else is fetched for the app. */
const mediaHost = (href: string) => {
  const u = new URL(href)
  return u.protocol === "https:" && (u.hostname === "openrouter.ai" || u.hostname.endsWith(".openrouter.ai") || u.hostname === "storage.googleapis.com")
}

/**
 * A finished image job's picture. OpenRouter only gives out a signed link on another site,
 * which a page can't read into the editor, so it's downloaded here and passed on.
 */
async function imageContent(jobUrl: string, index: number, headers: Headers, signal: AbortSignal, named: (res: Response) => Response) {
  const job = named(await fetch(jobUrl, { headers, signal }))
  if (!job.ok) return passOn(job)
  const body = (await job.json().catch(() => ({}))) as { urls?: unknown[] }
  const link = body.urls?.[index]
  if (typeof link !== "string") return json(404, { error: { message: "That picture isn't ready, or is no longer available." } })
  try {
    if (!mediaHost(link)) throw new Error("unexpected host")
  } catch {
    return json(502, { error: { message: "The picture is stored somewhere the site doesn't recognise." } })
  }
  // No key: the link is signed, and may be on another host.
  return passOn(await fetch(link, { signal }))
}

export const openrouter: Upstream = {
  prefix: "/api/openrouter",
  origin: "https://openrouter.ai/api",
  allow: {
    GET: [
      /^\/v1\/models$/,
      /^\/v1\/key$/,
      /^\/v1\/(images|videos)\/models$/,
      /^\/v1\/images\/models\/[\w.~-]+\/[\w.:~-]+\/endpoints$/,
      /^\/v1\/audio\/(speech|transcriptions)\/models$/,
      /^\/v1\/images\/jobs\/[\w-]{4,200}(\/content)?$/,
      /^\/v1\/videos\/[\w-]{4,200}(\/content)?$/,
    ],
    POST: [/^\/v1\/chat\/completions$/, /^\/v1\/images(\/jobs)?$/, /^\/v1\/videos$/, /^\/v1\/audio\/(speech|transcriptions)$/],
  },
  open: [/^\/v1\/models$/, /^\/v1\/images\/models\/.+\/endpoints$/, /^\/v1\/(images|videos)\/models$/, /^\/v1\/audio\/(speech|transcriptions)\/models$/],
  // Anyone could otherwise read the site account's pictures and videos, given a job's id.
  owner: [/^\/v1\/images\/jobs/, /^\/v1\/videos/],
  own: [/^\/v1\/key$/],
  slow: [/^\/v1\/images$/, /^\/v1\/audio\/transcriptions$/],
  forward: ["content-type", "accept"],
  keyEnv: "OPENROUTER_API_KEY",
}
