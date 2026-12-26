// Emails the AI drafts. It can't send anything: a draft waits, in the reply, until the user sends
// it, takes it to their own mail app, asks for a change or says no, and what they did is all the
// AI hears. Pure, unit tested; the card is EmailCard.tsx and the sending is on the server.
import { addressesIn, isAddress } from "../../netlify/shared/email.ts"

export type DraftState = "waiting" | "sent" | "handed" | "declined" | "changes" | "stopped"

export interface EmailDraft {
  /** The tool call it came from, so it's the same draft when the app is opened again. */
  id: string
  /** Goes with it to the server, which never sends the same one twice. */
  sendId: string
  to: string
  cc: string
  subject: string
  body: string
  state: DraftState
  /** Changed by the user from what the AI wrote. */
  edited?: boolean
  /** Addresses that didn't come from the user. */
  strangers?: string[]
  /** Where it was taken to be sent: "Gmail", "their mail app", or copied. */
  handedTo?: string
  /** What they asked to have changed. */
  wants?: string
  at?: number
}

const lines = (v: unknown) => (Array.isArray(v) ? v.join(", ") : String(v ?? "")).trim()

/** A new draft, from what the AI gave. `theirs` is everything the user has said. */
export function newDraft(id: string, sendId: string, a: Record<string, unknown>, theirs: string): EmailDraft {
  const to = lines(a.to)
  const cc = lines(a.cc)
  const said = theirs.toLowerCase()
  const strangers = [...addressesIn(to), ...addressesIn(cc)].filter((x) => !said.includes(x.toLowerCase()))
  return { id, sendId, to, cc, subject: lines(a.subject).replace(/\s+/g, " "), body: lines(a.body), state: "waiting", ...(strangers.length ? { strangers } : {}) }
}

/** What stops it being sent, if anything. */
export function notReady(d: Pick<EmailDraft, "to" | "cc" | "subject" | "body">): string | undefined {
  const to = addressesIn(d.to)
  const bad = [...to, ...addressesIn(d.cc)].find((a) => !isAddress(a))
  if (!to.length) return "Add who it's to."
  if (bad) return `“${bad}” isn't an email address.`
  if (!d.subject.trim()) return "Add a subject."
  if (!d.body.trim()) return "The email is empty."
  return undefined
}

/** Addresses still in it that the user never gave. */
export const unknownIn = (d: EmailDraft) => {
  const now = [...addressesIn(d.to), ...addressesIn(d.cc)]
  return (d.strangers ?? []).filter((s) => now.includes(s))
}

const LONGEST_LINK = 7_500

/** The draft opened in Gmail, or in whatever app handles email. Undefined when it's too long for a link. */
export function links(d: Pick<EmailDraft, "to" | "cc" | "subject" | "body">): { gmail?: string; mail?: string } {
  const to = addressesIn(d.to).filter(isAddress)
  const cc = addressesIn(d.cc).filter(isAddress)
  const q = (o: Record<string, string>) => Object.entries(o).filter(([, v]) => v).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&")
  const gmail = `https://mail.google.com/mail/?${q({ view: "cm", fs: "1", to: to.join(","), cc: cc.join(","), su: d.subject, body: d.body })}`
  const mail = `mailto:${to.map(encodeURIComponent).join(",").replace(/%40/g, "@")}?${q({ cc: cc.join(","), subject: d.subject, body: d.body.replace(/\n/g, "\r\n") })}`
  return { ...(gmail.length <= LONGEST_LINK ? { gmail } : {}), ...(mail.length <= LONGEST_LINK ? { mail } : {}) }
}

export const asText = (d: Pick<EmailDraft, "to" | "cc" | "subject" | "body">) => `To: ${d.to}\n${d.cc ? `Cc: ${d.cc}\n` : ""}Subject: ${d.subject}\n\n${d.body}`

/** What the AI is told once the user has decided. */
export function outcomeOf(d: EmailDraft): { text: string; did: string } {
  const to = addressesIn(d.to).join(", ") || "nobody yet"
  const changed = d.edited ? `\nThey changed it first. As it was in the end:\n${asText(d)}` : ""
  switch (d.state) {
    case "sent":
      return { text: `They approved it and it was sent to ${to}.${changed}`, did: `Sent the email to ${to}, with your approval` }
    case "handed":
      return { text: `They took the draft (${d.handedTo ?? "copied"}) to send it themselves. You can't tell whether they did, so don't say it was sent.${changed}`, did: `Drafted the email (${d.handedTo ?? "copied"})` }
    case "changes":
      return { text: `They didn't send it. They want this changed: “${d.wants}”. Make the change, keep everything else, and call draft_email again with the whole email.`, did: "Changing the email as you asked" }
    default:
      return { text: "They decided not to send it. Nothing was sent. Don't draft it again unless they ask.", did: "Didn't send the email" }
  }
}
