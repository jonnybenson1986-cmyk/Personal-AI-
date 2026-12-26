import assert from "node:assert/strict"
import { createServer } from "node:net"
import { test } from "node:test"
import { addressesIn, DAILY_EMAILS, type Email, isAddress, readEmail, sendEmail, senderFor } from "../netlify/shared/email.ts"
import { issuePass } from "../netlify/shared/passcode.ts"
import { sendWithGmail } from "../netlify/shared/smtp.ts"
import { toolNames, toolSpecs } from "../src/lib/chattools.ts"
import { asText, links, newDraft, notReady, outcomeOf, unknownIn } from "../src/lib/email.ts"
import { aboutEmail } from "../src/lib/router.ts"

const ENV: Record<string, string> = { OPENROUTER_API_KEY: "sk-or-v1-x", PAID_PASSCODE: "2468", EMAIL_API_KEY: "re_abc123", EMAIL_FROM: "Jonny <me@shop.example>" }
const env = (over: Record<string, string | undefined> = {}) => (name: string) => ({ ...ENV, ...over })[name]
function store() {
  const data = new Map<string, unknown>()
  return { data, get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, v), list: async (p: string) => [...data.keys()].filter((k) => k.startsWith(p)), delete: async (k: string) => void data.delete(k) }
}
const MAIL = { id: "draft-0001", to: ["sam@x.example"], cc: [], subject: "Hello", body: "Hi Sam" }
const PASS = issuePass(env())!
const ask = (body: unknown = MAIL, headers: Record<string, string> = { "x-site-pass": PASS, "sec-fetch-site": "same-origin" }) => new Request("https://s.example/.netlify/functions/send-email", { method: "POST", headers, body: JSON.stringify(body) })
/** A stand-in for Resend that keeps what it's sent. */
function resend(answer: () => Response = () => new Response('{"id":"1"}')) {
  const sent: { headers: Record<string, string>; body: any }[] = []
  return { sent, fetch: (async (url: string, init: RequestInit) => (assert.equal(url, "https://api.resend.com/emails"), sent.push({ headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) }), answer())) as typeof fetch }
}
const none = async () => assert.fail("Gmail wasn't meant to be used")
const run = async (req: Request, deps: Partial<Parameters<typeof sendEmail>[1]> = {}) => {
  const res = await sendEmail(req, { env: env(), store: store(), ip: "1.1.1.1", gmail: none, fetch: resend().fetch, ...deps })
  return { status: res.status, body: (await res.json()) as { sent?: boolean; already?: boolean; error?: { message: string; unsure?: boolean } } }
}

test("nobody but the owner can send, whatever they ask", async () => {
  const r = resend()
  const same = { "sec-fetch-site": "same-origin" }
  assert.equal((await run(ask(MAIL, same), { fetch: r.fetch })).status, 401)
  assert.equal((await run(ask(MAIL, { ...same, "x-site-pass": `${Date.now() + 1e9}.${"a".repeat(64)}` }), { fetch: r.fetch })).status, 401)
  // Without a passcode there's no owner to tell apart, so nobody can.
  assert.equal((await run(ask(), { env: env({ PAID_PASSCODE: undefined }), fetch: r.fetch })).status, 401)
  assert.equal((await run(ask(MAIL, { "x-site-pass": PASS, "sec-fetch-site": "cross-site" }), { fetch: r.fetch })).status, 403)
  assert.equal(r.sent.length, 0)
})

test("an approved email goes once, as it was approved", async () => {
  const r = resend()
  const s = store()
  assert.deepEqual(await run(ask({ ...MAIL, cc: ["lee@x.example"] }), { store: s, fetch: r.fetch }), { status: 200, body: { sent: true } })
  assert.deepEqual(r.sent[0].body, { from: "Jonny <me@shop.example>", to: ["sam@x.example"], cc: ["lee@x.example"], subject: "Hello", text: "Hi Sam" })
  assert.match(r.sent[0].headers["idempotency-key"], /^draft-0001-[0-9a-f]{16}$/)
  // Asked again, after the answer was lost on the way.
  assert.deepEqual((await run(ask(), { store: s, fetch: r.fetch })).body, { sent: true, already: true })
  assert.equal(r.sent.length, 1)
  // What's kept says nothing about who or what.
  assert.doesNotMatch(JSON.stringify([...s.data]), /sam@|Hello|Hi Sam/)
})

test("one that was refused can be put right and tried again; one that may have gone says so", async () => {
  const s = store()
  const refused = await run(ask(), { store: s, fetch: resend(() => new Response('{"name":"validation_error","message":"The shop.example domain is not verified."}', { status: 403 })).fetch })
  assert.equal(refused.status, 502)
  assert.match(refused.body.error!.message, /domain is not verified/)
  assert.equal((await run(ask(), { store: s })).status, 200)

  const lost = await run(ask({ ...MAIL, id: "draft-0002" }), { store: s, fetch: (() => Promise.reject(new TypeError("reset"))) as typeof fetch })
  assert.equal(lost.body.error!.unsure, true)
  assert.match(lost.body.error!.message, /check your Sent folder/)
  const gmail = env({ EMAIL_API_KEY: "abcd efgh ijkl mnop", EMAIL_FROM: "me@gmail.com" })
  await run(ask({ ...MAIL, id: "draft-0003" }), { store: s, env: gmail, gmail: () => Promise.reject(new Error("cut off")) })
  assert.equal((await run(ask({ ...MAIL, id: "draft-0003" }), { store: s, env: gmail, gmail: none })).status, 409)

  const bad = await run(ask(), { fetch: resend(() => new Response('{"name":"invalid_api_key","message":"re_abc123 is invalid"}', { status: 401 })).fetch })
  assert.doesNotMatch(JSON.stringify(bad.body), /re_abc123/)
})

test("there are limits, and without its records nothing is sent", async () => {
  const s = store()
  const now = Date.UTC(2026, 11, 26, 12)
  let last = 0
  for (let i = 0; i <= DAILY_EMAILS; i++) last = (await run(ask({ ...MAIL, id: `draft-1${i}000` }), { store: s, now, ip: `2.2.2.${i}` })).status
  assert.equal(last, 429)
  const quick = store()
  for (let i = 0; i < 6; i++) last = (await run(ask({ ...MAIL, id: `draft-2${i}000` }), { store: quick })).status
  assert.equal(last, 429)
  const r = resend()
  assert.equal((await run(ask(), { store: { ...store(), get: () => Promise.reject(new Error("down")) }, fetch: r.fetch })).status, 503)
  assert.equal(r.sent.length, 0)
})

test("addresses, subject and message are checked", () => {
  assert.deepEqual(readEmail({ to: [" a@b.co "], subject: " Hi\r\nBcc: x@evil.example ", body: "One\r\nTwo" }), { to: ["a@b.co"], cc: [], subject: "Hi Bcc: x@evil.example", text: "One\nTwo" })
  for (const to of [[], ["not one"], ["a@b.co\r\nBcc: x@y.co"], ["a@b.co, c@d.co"], ["a@b"], Array.from({ length: 11 }, (_, i) => `a${i}@b.co`)]) assert.equal(typeof readEmail({ to, subject: "x", body: "x" }), "string", JSON.stringify(to))
  assert.equal(typeof readEmail({ to: ["a@b.co"], subject: "", body: "x" }), "string")
  assert.equal(typeof readEmail({ to: ["a@b.co"], subject: "x", body: "x".repeat(60_000) }), "string")
  assert.equal(typeof readEmail(undefined), "string")
  assert.deepEqual(addressesIn("Sam <a@b.co>, c@d.co;\n e@f.co"), ["a@b.co", "c@d.co", "e@f.co"])
  assert.ok(isAddress("jo.o'neil+x@mail.shop.co.uk") && !isAddress("a b@c.co"))
})

test("the service is told from the key, however it was pasted", () => {
  assert.deepEqual(senderFor(env({ EMAIL_API_KEY: ' EMAIL_API_KEY="re_k_1" ' })), { by: "resend", key: "re_k_1", from: "Jonny <me@shop.example>" })
  assert.deepEqual(senderFor(env({ EMAIL_API_KEY: "abcd efgh ijkl mnop", EMAIL_FROM: '"Me <me@gmail.com>"' })), { by: "gmail", user: "me@gmail.com", password: "abcdefghijklmnop", from: "Me <me@gmail.com>" })
  assert.deepEqual(senderFor(env({ EMAIL_API_KEY: undefined })), { missing: "EMAIL_API_KEY" })
  assert.deepEqual(senderFor(env({ EMAIL_API_KEY: "sk-or-v1-abc" })), { missing: "EMAIL_API_KEY" })
  assert.deepEqual(senderFor(env({ EMAIL_FROM: "me" })), { missing: "EMAIL_FROM" })
})

/** A mail server that takes one message, or refuses the password. */
function mailServer(password: string) {
  const got = { from: "", to: [] as string[], message: "" }
  const server = createServer((c) => {
    let data = false
    let buffer = ""
    c.on("error", () => {})
    c.write("220 test\r\n")
    c.on("data", (d) => {
      buffer += d
      for (let i; (i = buffer.indexOf(data ? "\r\n.\r\n" : "\r\n")) >= 0; ) {
        const line = buffer.slice(0, i)
        buffer = buffer.slice(i + (data ? 5 : 2))
        if (data) {
          got.message = line
          data = false
          c.write("250 OK\r\n")
        } else if (/^EHLO/i.test(line)) c.write("250-test\r\n250 AUTH PLAIN\r\n")
        else if (/^AUTH PLAIN/i.test(line)) c.write(Buffer.from(line.slice(11), "base64").toString().split("\0")[2] === password ? "235 OK\r\n" : "535 no\r\n")
        else if (/^MAIL FROM/i.test(line)) (got.from = line), c.write("250 OK\r\n")
        else if (/^RCPT TO/i.test(line)) got.to.push(line.match(/<(.*?)>/)![1]), c.write("250 OK\r\n")
        else if (/^DATA/i.test(line)) (data = true), c.write("354 go\r\n")
        else c.write("250 OK\r\n")
      }
    })
  })
  return new Promise<{ port: number; got: typeof got; close(): void }>((r) => server.listen(0, "127.0.0.1", () => r({ port: (server.address() as { port: number }).port, got, close: () => server.close() })))
}

test("it goes through Gmail's kind of server too, and a wrong password is explained", async () => {
  const server = await mailServer("abcdefghijklmnop")
  const at = { host: "127.0.0.1", port: server.port, secure: false, ignoreTLS: true }
  const email: Email = { to: ["sam@x.example"], cc: ["lee@x.example"], subject: "Café menu", text: "Hi Sam,\n.\nThe end" }
  const sender = { by: "gmail" as const, user: "me@gmail.com", password: "abcdefghijklmnop", from: "Me <me@gmail.com>" }
  try {
    await sendWithGmail(email, sender, at)
    assert.deepEqual(server.got.to, ["sam@x.example", "lee@x.example"])
    assert.match(server.got.message, /^From: Me <me@gmail\.com>\r\nTo: sam@x\.example\r\nCc: lee@x\.example/)
    // A line that's only a dot would end the message early if it weren't protected.
    assert.match(server.got.message, /The end/)
    await assert.rejects(sendWithGmail(email, { ...sender, password: "wrongwrongwrongw" }, at), (e: Error & { unsure: boolean }) => /refused the app password/.test(e.message) && !e.unsure)
  } finally {
    server.close()
  }
  await assert.rejects(sendWithGmail(email, sender, at), (e: Error & { unsure: boolean }) => /couldn't be reached/.test(e.message) && !e.unsure)
})

test("a draft points out addresses the user never gave", () => {
  const d = newDraft("c1", "s1", { to: ["Sam@x.example", "boss@evil.example"], subject: "A\nB", body: "Hi" }, "Email sam@x.example about lunch")
  assert.deepEqual([d.to, d.subject, d.state, d.strangers], ["Sam@x.example, boss@evil.example", "A B", "waiting", ["boss@evil.example"]])
  assert.deepEqual(unknownIn(d), ["boss@evil.example"])
  assert.deepEqual(unknownIn({ ...d, to: "sam@x.example" }), [])
  assert.equal(newDraft("c1", "s1", { to: [], subject: "x", body: "y" }, "").strangers, undefined)
  assert.equal(notReady({ to: "", cc: "", subject: "x", body: "y" }), "Add who it's to.")
  assert.match(notReady({ to: "sam", cc: "", subject: "x", body: "y" })!, /isn't an email address/)
  assert.equal(notReady({ to: "Sam <a@b.co>", cc: "", subject: "x", body: "y" }), undefined)
})

test("it opens in Gmail or a mail app just as it is", () => {
  const { gmail, mail } = links({ to: "a@b.co, c@d.co", cc: "e@f.co", subject: "Q&A?", body: "One\nTwo & more" })
  const g = new URL(gmail!)
  assert.deepEqual([g.searchParams.get("to"), g.searchParams.get("cc"), g.searchParams.get("su"), g.searchParams.get("body")], ["a@b.co,c@d.co", "e@f.co", "Q&A?", "One\nTwo & more"])
  assert.equal(mail, "mailto:a@b.co,c@d.co?cc=e%40f.co&subject=Q%26A%3F&body=One%0D%0ATwo%20%26%20more")
  assert.deepEqual(links({ to: "a@b.co", cc: "", subject: "x", body: "é".repeat(5_000) }), {})
})

test("the AI is only told it was sent when it was", () => {
  const d = newDraft("c", "s", { to: ["a@b.co"], subject: "Hi", body: "Yo" }, "a@b.co")
  assert.match(outcomeOf({ ...d, state: "sent" }).text, /it was sent to a@b\.co\.$/)
  assert.match(outcomeOf({ ...d, state: "sent", edited: true, body: "Hello" }).text, /They changed it first[\s\S]*Hello$/)
  assert.match(outcomeOf({ ...d, state: "handed", handedTo: "Gmail" }).text, /can't tell whether they did/)
  assert.match(outcomeOf({ ...d, state: "changes", wants: "shorter" }).text, /“shorter”[\s\S]*draft_email again/)
  for (const state of ["declined", "stopped", "waiting"] as const) assert.match(outcomeOf({ ...d, state }).text, /Nothing was sent/)
  assert.equal(asText(d), "To: a@b.co\nSubject: Hi\n\nYo")
})

test("drafting is offered when they want something emailed", () => {
  for (const text of ["email Sam the summary", "Write an e-mail to my landlord", "send this to jo@x.example", "find the docs, write the code, test it, then email me the summary", "send him a message saying I'm late"]) assert.ok(aboutEmail(text), text)
  for (const text of ["write a poem", "what's the weather", "send a rocket to Mars", "sort this list"]) assert.ok(!aboutEmail(text), text)
  const setting = { smallTalk: false, lookups: true, memory: false, cowork: false, repo: false, cut: false, otherChats: false, comparing: false }
  assert.ok(toolNames({ ...setting, mailing: true }).includes("draft_email") && !toolNames(setting).includes("draft_email"))
  // It says what it does; nothing on offer sends.
  assert.match(toolSpecs(["draft_email"])[0].function.description!, /Nothing is sent by this/)
})
