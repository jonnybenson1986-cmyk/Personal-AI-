import assert from "node:assert/strict"
import { afterEach, test } from "node:test"
import { openrouter, paidFeature, patient, proxy } from "../netlify/shared/proxy.ts"
import { allowedUrl } from "../netlify/shared/read.ts"

const env = (vars: Record<string, string>) => (name: string) => vars[name]
const site = env({ OPENROUTER_API_KEY: "sk-or-site" })
const realFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = realFetch
})
const at = (path: string, init: RequestInit = {}) => new Request(`https://site.app/api/openrouter${path}`, init)
const mine = { authorization: "Bearer sk-or-mine" }

test("extras that are billed even on free models are refused on the site's key", () => {
  const refused = (extra: Record<string, unknown>) => paidFeature(new TextEncoder().encode(JSON.stringify({ model: "x:free", ...extra })).buffer as ArrayBuffer)
  assert.equal(refused({ tools: [{ type: "openrouter:web_search" }] })?.status, 403)
  assert.equal(refused({ tools: [{ type: "function", function: { name: "a" } }, { type: "openrouter:web_fetch" }] })?.status, 403)
  assert.equal(refused({ web_search_options: {} })?.status, 403)
  assert.equal(refused({ preset: "x" })?.status, 403)
  // PDFs are read by a paid engine unless told otherwise.
  assert.equal(refused({ messages: [{ role: "user", content: [{ type: "file", file: { file_data: "data:application/pdf;base64,AA" } }] }] })?.status, 403)
  assert.equal(refused({ tools: [{ type: "function", function: { name: "read_file" } }], messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }] }), undefined)
})

test("media catalogues are open; media jobs need the user's own key or an unlocked device", async () => {
  const calls: { url: string; auth: string | null }[] = []
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, auth: new Headers(init?.headers).get("authorization") })
    return new Response("{}", { headers: { "content-type": "application/json" } })
  }) as typeof fetch
  for (const path of ["/v1/images/models", "/v1/videos/models", "/v1/audio/speech/models", "/v1/audio/transcriptions/models"]) assert.equal((await proxy(at(path), openrouter, env({}))).status, 200, path)
  assert.ok(calls.every((c) => c.auth === null))
  const before = calls.length
  for (const path of ["/v1/videos/job-1234", "/v1/videos/job-1234/content?index=0", "/v1/images/jobs/gen-img-1", "/v1/images/jobs/gen-img-1/content"]) assert.equal((await proxy(at(path), openrouter, site)).status, 403, path)
  assert.equal((await proxy(at("/v1/videos", { method: "POST", body: JSON.stringify({ model: "x:free", prompt: "a" }) }), openrouter, site)).status, 403)
  assert.equal((await proxy(at("/v1/images", { method: "POST", body: JSON.stringify({ model: "openai/gpt-image-2", prompt: "a" }) }), openrouter, site)).status, 403)
  assert.equal(calls.length, before)
  assert.equal((await proxy(at("/v1/videos/job-1234"), openrouter, site, true)).status, 200)
  assert.equal(calls.at(-1)!.auth, "Bearer sk-or-site")
  assert.equal((await proxy(at("/v1/videos/job-1234", { headers: mine }), openrouter, env({}))).status, 200)
  assert.equal(calls.at(-1)!.auth, "Bearer sk-or-mine")
  // A free voice works on the site's key without unlocking.
  assert.equal((await proxy(at("/v1/audio/speech", { method: "POST", body: JSON.stringify({ model: "fish-audio/s3-pro:free", input: "hi" }) }), openrouter, site)).status, 200)
  for (const [method, path] of [["DELETE", "/v1/videos/job-1234"], ["GET", "/v1/images/jobs/../../credits"], ["GET", "/v1/videos/a/b/content"]]) assert.equal((await proxy(at(path, { method, headers: mine }), openrouter, site)).status, 404, path)
})

test("a finished picture is downloaded for the app, without the key, and only from OpenRouter's storage", async () => {
  const calls: { url: string; auth: string | null }[] = []
  let link = "https://storage.googleapis.com/openrouter-generated-media-us/v1/a.png"
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, auth: new Headers(init?.headers).get("authorization") })
    return url.includes("/images/jobs/")
      ? new Response(JSON.stringify({ status: "completed", urls: [link] }), { headers: { "content-type": "application/json" } })
      : new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "image/png", "content-length": "3" } })
  }) as typeof fetch
  const res = await proxy(at("/v1/images/jobs/gen-img-1/content?index=0", { headers: mine }), openrouter, env({}))
  assert.equal(res.headers.get("content-type"), "image/png")
  assert.equal(res.headers.get("content-length"), "3")
  assert.equal((await res.arrayBuffer()).byteLength, 3)
  assert.deepEqual(calls.map((c) => c.auth), ["Bearer sk-or-mine", null])
  assert.equal((await proxy(at("/v1/images/jobs/gen-img-1/content?index=4", { headers: mine }), openrouter, env({}))).status, 404)
  link = "http://169.254.169.254/latest"
  assert.equal((await proxy(at("/v1/images/jobs/gen-img-1/content", { headers: mine }), openrouter, env({}))).status, 502)
  assert.ok(!calls.some((c) => c.url.includes("169.254")))
})

const later = <T>(ms: number, value: T) => new Promise<T>((resolve) => setTimeout(resolve, ms, value))

test("a slow answer keeps the connection open and is still valid JSON", async () => {
  const quick = await patient(later(1, new Response("nope", { status: 429 })), 50, 5)
  assert.equal(quick.status, 429)
  const slow = await patient(later(60, new Response('{"data":[1]}')), 10, 5)
  assert.equal(slow.status, 200)
  const text = await slow.text()
  assert.match(text, /^ +\{/)
  assert.deepEqual(JSON.parse(text), { data: [1] })
  const failed = await patient(later(40, new Response('{"error":{"message":"No credit"}}', { status: 402 })), 10, 5)
  assert.deepEqual(await failed.json(), { error: { message: "No credit", status: 402 } })
  const lost = await patient(later(30, 0).then(() => Promise.reject(new Error("reset"))), 10, 5)
  assert.equal(((await lost.json()) as { error: { status: number } }).error.status, 502)
})

test("the page reader refuses odd ports and a trailing dot on local names", () => {
  assert.equal(allowedUrl("http://localtest.me:9001/x"), undefined)
  assert.equal(allowedUrl("http://localhost./x"), undefined)
  assert.equal(allowedUrl("http://printer.local./x"), undefined)
  assert.equal(allowedUrl("https://example.com:443/x")?.href, "https://example.com/x")
})
