// Sending an email the owner has read and approved (EmailCard.tsx). The site is public, so only a
// device unlocked with the owner's passcode can send; what's sent is checked, limited and never
// sent twice. Nothing here decides to send: that takes a tap on "Approve & send". Unit tested.
import { type CounterStore, limitResponse } from "./limit.ts"
import { paidUnlocked } from "./passcode.ts"

type Env = (name: string) => string | undefined

export interface Email {
  to: string[]
  cc: string[]
  subject: string
  text: string
}

export type Sender = { by: "resend"; key: string; from: string } | { by: "gmail"; user: string; password: string; from: string }

const ADDRESS = /^[^\s@<>()[\]\\,;:"]{1,64}@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/i
export const isAddress = (text: string) => ADDRESS.test(text)

/** Addresses as people type them: "a@b.com, Sam <c@d.com>". */
export const addressesIn = (text: string) =>
  text
    .split(/[,;\n]+/)
    .map((part) => (part.match(/<([^<>]*)>\s*$/)?.[1] ?? part).trim())
    .filter(Boolean)

/** How this site sends email, from what's set on Netlify, or the name of what's missing. */
export function senderFor(env: Env): Sender | { missing: "EMAIL_API_KEY" | "EMAIL_FROM" } {
  const raw = (env("EMAIL_API_KEY") ?? "").trim()
  const from = (env("EMAIL_FROM") ?? "").replace(/^\s*["']|["']\s*$/g, "").replace(/[\r\n]/g, "").trim()
  const address = addressesIn(from)[0] ?? ""
  const resend = raw.match(/\bre_[A-Za-z0-9_]+/)?.[0]
  // A Google app password is 16 letters, shown in fours.
  const password = raw.replace(/^EMAIL_API_KEY\s*=\s*/, "").replace(/["'\s]/g, "")
  if (!resend && !/^[a-z]{16}$/i.test(password)) return { missing: "EMAIL_API_KEY" }
  if (!isAddress(address)) return { missing: "EMAIL_FROM" }
  return resend ? { by: "resend", key: resend, from } : { by: "gmail", user: address, password, from }
}

export const canSend = (env: Env) => !("missing" in senderFor(env))

const MOST_PEOPLE = 10
const SUBJECT_CHARS = 200
const BODY_CHARS = 50_000

/** Reads what a device wants to send, or says what's wrong with it. */
export function readEmail(raw: unknown): Email | string {
  const r = (raw ?? {}) as Record<string, unknown>
  const list = (v: unknown) => (Array.isArray(v) ? v.map((x) => String(x).trim()).filter(Boolean) : [])
  const to = list(r.to)
  const cc = list(r.cc)
  const bad = [...to, ...cc].find((a) => !isAddress(a))
  if (bad) return `“${bad.slice(0, 80)}” isn't an email address.`
  if (!to.length) return "Who is it to?"
  if (to.length + cc.length > MOST_PEOPLE) return `An email from here can go to ${MOST_PEOPLE} people at most.`
  // One line, so nothing can be slipped into the headers.
  const subject = String(r.subject ?? "").replace(/\s+/g, " ").trim()
  if (!subject) return "It needs a subject."
  if (subject.length > SUBJECT_CHARS) return "The subject is too long."
  const text = String(r.body ?? "").replace(/\r\n?/g, "\n").trim()
  if (!text) return "The email is empty."
  if (text.length > BODY_CHARS) return "The email is too long to send from here."
  return { to, cc, subject, text }
}

/** It couldn't be sent. `unsure` when it may have gone anyway. */
export class EmailError extends Error {
  readonly unsure: boolean
  constructor(message: string, unsure = false) {
    super(message)
    this.unsure = unsure
  }
}

export async function sendWithResend(email: Email, key: string, from: string, once: string, doFetch: typeof fetch = fetch): Promise<void> {
  const res = await doFetch("https://api.resend.com/emails", {
    method: "POST",
    // Resend itself won't send the same thing twice under one of these.
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json", "idempotency-key": once },
    body: JSON.stringify({ from, to: email.to, ...(email.cc.length ? { cc: email.cc } : {}), subject: email.subject, text: email.text }),
    signal: AbortSignal.timeout(20_000),
  }).catch(() => {
    throw new EmailError("The email service couldn't be reached.", true)
  })
  if (res.ok) return void (await res.body?.cancel().catch(() => {}))
  const { name, message } = (await res.json().catch(() => ({}))) as { name?: string; message?: string }
  if (res.status === 401 || /api_key/.test(name ?? "")) throw new EmailError("Resend refused the site's key (EMAIL_API_KEY on Netlify).")
  if (res.status === 429) throw new EmailError("Resend's sending limit is reached for now. Try again later.")
  if (res.status >= 500) throw new EmailError(`Resend is having trouble (${res.status}).`, true)
  // Such as "The example.com domain is not verified": the owner's to put right, so it's passed on.
  throw new EmailError(message ? `Resend said: ${message.slice(0, 300)}` : `Resend answered ${res.status}.`)
}

const DAY_MS = 86_400_000
export const DAILY_EMAILS = 50
const PER_MINUTE = 5

export interface SendDeps {
  env: Env
  /** Counts, and which emails have gone. */
  store: CounterStore
  ip?: string
  gmail(email: Email, sender: Extract<Sender, { by: "gmail" }>): Promise<void>
  fetch?: typeof fetch
  now?: number
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } })
const no = (status: number, message: string, unsure = false) => json(status, { error: { message, ...(unsure ? { unsure } : {}) } })

async function fingerprint(text: string) {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)))
  return [...bytes.slice(0, 8)].map((b) => b.toString(16).padStart(2, "0")).join("")
}

export async function sendEmail(req: Request, deps: SendDeps): Promise<Response> {
  const { env, store, now = Date.now() } = deps
  // Only this app's own pages (browsers send this header), on a device the owner unlocked.
  const site = req.headers.get("sec-fetch-site")
  if (req.method !== "POST" || (site && site !== "same-origin")) return no(403, "Not allowed.")
  const over = await limitResponse(store, "email", deps.ip, PER_MINUTE)
  if (over) return over
  if (!paidUnlocked(req.headers.get("x-site-pass"), env)) return no(401, "Only the owner can send email from here. Enter the site's passcode in Settings on this device.")
  const sender = senderFor(env)
  if ("missing" in sender) return no(404, `Sending isn't set up on this site: ${sender.missing} is missing on Netlify.`)

  const raw = (await req.json().catch(() => undefined)) as Record<string, unknown> | undefined
  const id = typeof raw?.id === "string" && /^[\w-]{8,80}$/.test(raw.id) ? raw.id : undefined
  if (!raw || !id) return no(400, "That request couldn't be read.")
  const email = readEmail(raw)
  if (typeof email === "string") return no(400, email)

  const gone = `sent/${id}`
  const today = `rl/email-day/site/${(Math.floor(now / DAY_MS) + 1) * 1_440}`
  try {
    const before = (await store.get(gone)) as { state?: string } | null | undefined
    if (before?.state === "sent") return json(200, { sent: true, already: true })
    // It was cut off partway last time. Resend can be asked again safely; Gmail can't.
    if (before?.state === "sending" && sender.by === "gmail") return no(409, "This may already have been sent. Check your Sent folder before trying again.", true)
    const count = Number((await store.get(today)) ?? 0)
    if (count >= DAILY_EMAILS) return no(429, `That's today's limit of ${DAILY_EMAILS} emails from here.`)
    await store.set(today, count + 1)
    await store.set(gone, { state: "sending", at: now })
  } catch {
    // Without its records it can't be sure of not sending twice.
    return no(503, "The email couldn't be sent just now. Try again in a minute.")
  }
  try {
    if (sender.by === "resend") await sendWithResend(email, sender.key, sender.from, `${id}-${await fingerprint(JSON.stringify(email))}`, deps.fetch)
    else await deps.gmail(email, sender)
  } catch (e) {
    const known = e instanceof EmailError
    console.error(JSON.stringify({ event: "email-failed", by: sender.by, message: known ? e.message : "unexpected" }))
    const unsure = known ? e.unsure : true
    if (!unsure) await store.delete(gone).catch(() => {})
    return no(502, `${known ? e.message : "Something went wrong while sending."}${unsure ? " It isn't certain whether it went, so check your Sent folder before trying again." : ""}`, unsure)
  }
  await store.set(gone, { state: "sent", at: now }).catch(() => {})
  return json(200, { sent: true })
}
