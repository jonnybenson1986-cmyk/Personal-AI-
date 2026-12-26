import assert from "node:assert/strict"
import { afterEach, test } from "node:test"
import { issuePass } from "../netlify/shared/passcode.ts"
import { type JobRecord, type JobStore, jobsApi, newJobId, purgeOld, readStream, runJob, upstreamFor, validJobId } from "../netlify/shared/jobs.ts"

const realFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = realFetch
})

function memoryStore() {
  const data = new Map<string, unknown>()
  const store: JobStore = {
    get: async (k) => (data.has(k) ? structuredClone(data.get(k)) : null),
    set: async (k, v) => void data.set(k, structuredClone(v)),
    delete: async (k) => void data.delete(k),
    list: async (prefix) => [...data.keys()].filter((k) => k.startsWith(prefix)),
  }
  return { store, data }
}

const sse = (...events: unknown[]) => events.map((e) => `data: ${typeof e === "string" ? e : JSON.stringify(e)}\n\n`).join("")
const chunk = (content: string, extra: Record<string, unknown> = {}) => ({ model: "google/gemma:free", choices: [{ index: 0, delta: { content } }], ...extra })
const env = (vars: Record<string, string>) => (n: string) => vars[n]
const input = { provider: "openrouter", model: "openrouter/free", messages: [{ role: "user", content: "hi" }] }

async function api(store: JobStore, method: string, path: string, body?: unknown, opts: { vars?: Record<string, string>; start?: () => Promise<Response> } = {}) {
  const starts: string[] = []
  const res = await jobsApi(new Request(`https://site.example${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body) }), {
    store,
    env: env(opts.vars ?? {}),
    start: async (b) => {
      starts.push(b)
      return opts.start ? opts.start() : new Response(null, { status: 202 })
    },
  })
  return { res, json: (await res.json()) as Record<string, any>, starts }
}

test("job ids carry their time and are hard to guess", () => {
  const id = newJobId()
  assert.ok(validJobId(id))
  assert.ok(!validJobId("../job"))
  assert.ok(!validJobId("abc"))
})

test("the site's key is only used for free models; a user key goes straight through", () => {
  assert.deepEqual(upstreamFor({ ...input, provider: "openrouter" }, {}, env({})), { error: "Add your free OpenRouter key in Settings to start chatting.", code: 401 })
  assert.equal((upstreamFor({ ...input, provider: "openrouter", model: "openai/gpt-5" }, {}, env({ OPENROUTER_API_KEY: "sk-or-site" })) as { code: number }).code, 403)
  const site = upstreamFor({ ...input, provider: "openrouter" }, { openrouterKey: "set-on-server" }, env({ OPENROUTER_API_KEY: "sk-or-site" }))
  assert.equal((site as { key: string }).key, "sk-or-site")
  const mine = upstreamFor({ ...input, provider: "openrouter", model: "openai/gpt-5", reasoning: true }, { openrouterKey: "sk-or-mine" }, env({}))
  assert.deepEqual(mine, { url: "https://openrouter.ai/api/v1/chat/completions", key: "sk-or-mine", extra: { reasoning: { effort: "high" } } })
})

test("starting a job saves the request without the key and starts the background function", async () => {
  const { store, data } = memoryStore()
  const { res, json, starts } = await api(store, "POST", "/api/jobs", { input, secrets: { openrouterKey: "sk-or-mine" } })
  assert.equal(res.status, 201)
  assert.ok(validJobId(json.id))
  assert.deepEqual(data.get(`input/${json.id}`), { ...input, reasoning: false })
  assert.equal((data.get(`job/${json.id}`) as JobRecord).status, "queued")
  assert.ok(![...data.values()].some((v) => JSON.stringify(v).includes("sk-or-mine")))
  assert.deepEqual(JSON.parse(starts[0]), { id: json.id, secrets: { openrouterKey: "sk-or-mine" } })
})

test("problems known up front are answered straight away", async () => {
  const { store, data } = memoryStore()
  assert.equal((await api(store, "POST", "/api/jobs", { input, secrets: {} })).res.status, 401)
  assert.equal((await api(store, "POST", "/api/jobs", { input: { ...input, messages: [] }, secrets: {} })).res.status, 400)
  assert.equal((await api(store, "POST", "/api/jobs", "not json")).res.status, 400)
  // The background function couldn't be started: nothing is left behind.
  const failed = await api(store, "POST", "/api/jobs", { input, secrets: { openrouterKey: "sk-or-mine" } }, { start: async () => new Response("no", { status: 404 }) })
  assert.equal(failed.res.status, 503)
  assert.equal(data.size, 0)
})

test("progress is read from an offset, and jobs can be cancelled and removed", async () => {
  const { store, data } = memoryStore()
  const id = newJobId()
  data.set(`job/${id}`, { status: "running", text: "Hello world", thinking: "Hmm", updated: 1 })
  const { json } = await api(store, "GET", `/api/jobs/${id}?text=6&thinking=3`)
  assert.equal(json.text, "world")
  assert.equal(json.thinking, "")
  assert.equal(json.textLength, 11)
  assert.equal(json.thinkingLength, 3)
  assert.equal((await api(store, "POST", `/api/jobs/${id}/cancel`)).res.status, 200)
  assert.equal(data.get(`cancel/${id}`), true)
  assert.equal((await api(store, "DELETE", `/api/jobs/${id}`)).res.status, 200)
  assert.equal(data.size, 0)
  assert.equal((await api(store, "GET", `/api/jobs/${id}`)).res.status, 404)
  assert.equal((await api(store, "GET", "/api/jobs/not-an-id")).res.status, 404)
})

test("a stream split anywhere is read into text, thinking and the serving model", async () => {
  const body = sse({ model: "m:free", choices: [{ delta: { reasoning: "Let me think. " } }] }, chunk("Hel"), chunk("lo"), { choices: [{ delta: {}, finish_reason: "length" }] }, "[DONE]")
  const bytes = new TextEncoder().encode(": comment\n\n" + body)
  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      for (let i = 0; i < bytes.length; i += 7) c.enqueue(bytes.slice(i, i + 7))
      c.close()
    },
  })
  const job: JobRecord = { status: "running", text: "", thinking: "", updated: 0 }
  let calls = 0
  await readStream(stream, job, async () => void calls++)
  assert.equal(job.text, "Hello")
  assert.equal(job.thinking, "Let me think. ")
  assert.equal(job.servedBy, "m:free")
  assert.equal(job.notice, "The response hit the length limit.")
  assert.ok(calls > 3)
})

async function startedJob(store: JobStore) {
  const { json } = await api(store, "POST", "/api/jobs", { input, secrets: { openrouterKey: "sk-or-mine" } })
  return json.id as string
}

test("a job runs to the end, once, and the request is removed", async () => {
  const { store, data } = memoryStore()
  const id = await startedJob(store)
  const calls: { url: string; init: RequestInit }[] = []
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, init })
    return new Response(sse(chunk("Done "), chunk("here."), "[DONE]"), { headers: { "content-type": "text/event-stream" } })
  }) as typeof fetch
  await runJob(id, { openrouterKey: "sk-or-mine" }, { store, env: env({}), openrouterOrigin: "https://mock/api" })
  const job = data.get(`job/${id}`) as JobRecord
  assert.equal(job.status, "done")
  assert.equal(job.text, "Done here.")
  assert.equal(calls[0].url, "https://mock/api/v1/chat/completions")
  assert.equal(new Headers(calls[0].init.headers).get("authorization"), "Bearer sk-or-mine")
  assert.deepEqual(JSON.parse(String(calls[0].init.body)), { model: input.model, messages: input.messages, stream: true })
  assert.ok(!data.has(`input/${id}`))
  // A retry of the background function finds nothing to do.
  await runJob(id, { openrouterKey: "sk-or-mine" }, { store, env: env({}), openrouterOrigin: "https://mock/api" })
  assert.equal(calls.length, 1)
})

test("upstream errors are recorded with their status", async () => {
  const { store, data } = memoryStore()
  const id = await startedJob(store)
  globalThis.fetch = (async () => new Response('{"error":{"message":"Rate limit exceeded"}}', { status: 429 })) as unknown as typeof fetch
  await runJob(id, { openrouterKey: "sk-or-mine" }, { store, env: env({}) })
  const job = data.get(`job/${id}`) as JobRecord
  assert.deepEqual([job.status, job.error, job.code], ["error", "Rate limit exceeded", 429])
})

test("cancelling stops the job while it streams", async () => {
  const { store, data } = memoryStore()
  const id = await startedJob(store)
  globalThis.fetch = (async (_: string, init: RequestInit) => {
    const enc = new TextEncoder()
    let n = 0
    return new Response(
      new ReadableStream({
        async pull(c) {
          if (init.signal?.aborted) return c.error(init.signal.reason)
          await new Promise((r) => setTimeout(r, 150))
          if (++n === 3) await store.set(`cancel/${id}`, true)
          c.enqueue(enc.encode(sse(chunk("word "))))
        },
      }),
    )
  }) as typeof fetch
  let saved: JobRecord | undefined
  const set = store.set
  store.set = async (k, v) => {
    if (k === `job/${id}`) saved = v as JobRecord
    return set(k, v)
  }
  await runJob(id, { openrouterKey: "sk-or-mine" }, { store, env: env({}) })
  assert.ok(saved!.text.startsWith("word"))
  // The app stopped asking, so nothing is kept.
  assert.equal(data.size, 0)
})

test("a job cancelled before it starts never calls the model", async () => {
  const { store, data } = memoryStore()
  const id = await startedJob(store)
  await store.set(`cancel/${id}`, true)
  let called = false
  globalThis.fetch = (async () => {
    called = true
    return new Response("")
  }) as unknown as typeof fetch
  await runJob(id, { openrouterKey: "sk-or-mine" }, { store, env: env({}) })
  assert.equal(called, false)
  assert.equal(data.size, 0)
})

test("old jobs are cleaned up, recent ones kept", async () => {
  const { store, data } = memoryStore()
  const now = Date.now()
  const old = `${(now - 2 * 86_400_000).toString(36)}-${crypto.randomUUID()}`
  const fresh = newJobId()
  data.set(`job/${old}`, {})
  data.set(`cancel/${old}`, true)
  data.set(`job/${fresh}`, {})
  await purgeOld(store, now)
  assert.deepEqual([...data.keys()], [`job/${fresh}`])
})

test("a team job runs each agent in order, passing on the reports, and keeps them all", async () => {
  const { store, data } = memoryStore()
  const team = { task: "Plan a launch", members: [{ name: "Researcher", brief: "You research." }, { name: "Writer", brief: "You write." }] }
  const { res, json } = await api(store, "POST", "/api/jobs", { input: { provider: "openrouter", model: "openrouter/free", messages: [], team }, secrets: { openrouterKey: "sk-or-mine" } })
  assert.equal(res.status, 201)
  const bodies: any[] = []
  globalThis.fetch = (async (_: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body))
    bodies.push(body)
    return new Response(sse(chunk(bodies.length === 1 ? "## Summary\nFound 3 trends" : "## Summary\nWrote the plan")), { headers: { "content-type": "text/event-stream" } })
  }) as typeof fetch
  await runJob(json.id, { openrouterKey: "sk-or-mine" }, { store, env: env({}) })
  const job = data.get(`job/${json.id}`) as JobRecord
  assert.equal(job.status, "done")
  assert.deepEqual(job.steps!.map((s) => [s.name, s.status, s.text]), [
    ["Researcher", "done", "## Summary\nFound 3 trends"],
    ["Writer", "done", "## Summary\nWrote the plan"],
  ])
  assert.equal(bodies.length, 2)
  assert.ok(bodies[0].messages[0].content.startsWith("You research."))
  assert.equal(bodies[0].messages[1].content, "Plan a launch")
  assert.ok(bodies[1].messages[0].content.startsWith("You write."))
  assert.match(bodies[1].messages[1].content, /<report from="Researcher">\n## Summary\nFound 3 trends\n<\/report>/)
  assert.equal(bodies[1].stream, true)
})

test("when a team member fails, earlier reports are kept and later ones never start", async () => {
  const { store, data } = memoryStore()
  const team = { task: "Review", members: [{ name: "A", brief: "a" }, { name: "B", brief: "b" }, { name: "C", brief: "c" }] }
  const { json } = await api(store, "POST", "/api/jobs", { input: { provider: "openrouter", model: "openrouter/free", messages: [], team }, secrets: { openrouterKey: "sk-or-mine" } })
  let calls = 0
  globalThis.fetch = (async () =>
    ++calls === 1
      ? new Response(sse(chunk("A's report")))
      : new Response('{"error":{"message":"Rate limit exceeded"}}', { status: 429, headers: { "retry-after": "0" } })) as unknown as typeof fetch
  await runJob(json.id, { openrouterKey: "sk-or-mine" }, { store, env: env({}) })
  const job = data.get(`job/${json.id}`) as JobRecord
  assert.equal(job.status, "error")
  assert.equal(job.error, "B: Rate limit exceeded")
  assert.equal(job.code, 429)
  assert.deepEqual(job.steps!.map((s) => s.status), ["done", "error", "waiting"])
  assert.equal(job.steps![0].text, "A's report")
  // B was tried twice (once more after the rate limit), C never.
  assert.equal(calls, 3)
})

test("bad teams are refused before a job starts", async () => {
  const { store } = memoryStore()
  const bad = await api(store, "POST", "/api/jobs", { input: { provider: "openrouter", model: "openrouter/free", messages: [], team: { task: "x", members: [] } }, secrets: { openrouterKey: "sk-or-x" } })
  assert.equal(bad.res.status, 400)
  assert.match(bad.json.error.message, /1 to 6 agents/)
})

test("a busy provider is tried once more before the job fails, after its Retry-After", async () => {
  const { store, data } = memoryStore()
  const id = await startedJob(store)
  let calls = 0
  globalThis.fetch = (async () =>
    ++calls === 1 ? new Response("busy", { status: 503, headers: { "retry-after": "0" } }) : new Response(sse(chunk("Second time lucky"), "[DONE]"))) as unknown as typeof fetch
  await runJob(id, { openrouterKey: "sk-or-mine" }, { store, env: env({}) })
  const job = data.get(`job/${id}`) as JobRecord
  assert.deepEqual([job.status, job.text, calls], ["done", "Second time lucky", 2])
})

test("starting the same job twice (same key) returns the first job", async () => {
  const { store, data } = memoryStore()
  const key = crypto.randomUUID()
  const body = { input, secrets: { openrouterKey: "sk-or-mine" }, idempotencyKey: key }
  const first = await api(store, "POST", "/api/jobs", body)
  const again = await api(store, "POST", "/api/jobs", body)
  assert.equal(again.json.id, first.json.id)
  assert.equal(again.json.replay, true)
  assert.equal(again.starts.length, 0)
  assert.equal([...data.keys()].filter((k) => k.startsWith("job/")).length, 1)
  // An old start key is cleaned up with its job.
  await purgeOld(store, Date.now() + 2 * 86_400_000)
  assert.equal(data.size, 0)
})

test("a chosen free model falls back to OpenRouter's free router; the router and paid models don't", () => {
  assert.deepEqual((upstreamFor({ ...input, provider: "openrouter", model: "google/gemma:free" }, { openrouterKey: "sk-or-mine" }, env({})) as { extra: unknown }).extra, {
    models: ["google/gemma:free", "openrouter/free"],
  })
  assert.deepEqual((upstreamFor({ ...input, provider: "openrouter" }, { openrouterKey: "sk-or-mine" }, env({})) as { extra: unknown }).extra, {})
  assert.deepEqual((upstreamFor({ ...input, provider: "openrouter", model: "openai/gpt-5" }, { openrouterKey: "sk-or-mine" }, env({})) as { extra: unknown }).extra, {})
})

test("the polling endpoint doesn't start jobs: starts go through the rate-limited /api/job-start", async () => {
  const { store } = memoryStore()
  const res = await jobsApi(new Request("https://site.example/api/jobs", { method: "POST", body: JSON.stringify({ input, secrets: { openrouterKey: "sk-or-mine" } }) }), {
    store,
    env: env({}),
    start: async () => new Response(null, { status: 202 }),
    allowStart: false,
  })
  assert.equal(res.status, 405)
})

const lookup = { type: "function", function: { name: "convert_currency", description: "Converts money", parameters: { type: "object", properties: { amount: { type: "number" } }, required: ["amount"] } } }

test("how a reply is to be made is checked before it starts, and kept with the request", async () => {
  const { store, data } = memoryStore()
  const start = (more: Record<string, unknown>) => api(store, "POST", "/api/jobs", { input: { ...input, ...more }, secrets: { openrouterKey: "sk-or-mine" } })
  for (const [more, why] of [
    [{ models: "openrouter/free" }, /models couldn't be read/],
    [{ models: ["a", "b", "c", "d"] }, /models couldn't be read/],
    [{ effort: "enormous" }, /thinking level/],
    [{ tools: [{ type: "openrouter:web_search" }] }, /tools couldn't be read/],
    [{ tools: Array(30).fill(lookup) }, /tools couldn't be read/],
    [{ tools: [{ ...lookup, function: { ...lookup.function, description: "x".repeat(50_000) } }] }, /tools couldn't be read/],
  ] as const) {
    const { res, json } = await start(more)
    assert.equal(res.status, 400)
    assert.match(json.error.message, why)
  }
  assert.equal(data.size, 0)
  const asked = { models: ["openrouter/free", "z-ai/glm-5.3:free"], effort: "high", tools: [lookup], check: true, long: true, first: "convert_currency", search: true, context: 128_000 }
  // A tool that has to come first must be one of those on offer.
  assert.equal(((await start({ tools: [lookup], first: "fly" })).json.id && (data.get([...data.keys()].find((k) => k.startsWith("input/"))!) as any)).first, undefined)
  data.clear()
  const { json } = await start({ ...asked, something: "else" })
  assert.deepEqual(data.get(`input/${json.id}`), { ...input, reasoning: false, ...asked })
})

test("the site's key stays with free models and free features, whatever else is asked for", () => {
  const vars = env({ OPENROUTER_API_KEY: "sk-or-site", PAID_PASSCODE: "2468" })
  const up = (more: object, secrets = {}) => upstreamFor({ ...input, provider: "openrouter", ...more }, secrets, vars) as { code?: number; key?: string }
  assert.equal(up({ models: ["openrouter/free", "z-ai/glm-5.3:free"], effort: "high", tools: [lookup], check: true }).key, "sk-or-site")
  assert.equal(up({ models: ["openrouter/free", "anthropic/claude-opus"] }).code, 403)
  assert.equal(up({ search: true }).code, 403)
  // Unlocked with the passcode, or paid for with the user's own key, it's all allowed.
  for (const secrets of [{ sitePass: issuePass(vars) }, { openrouterKey: "sk-or-mine" }]) assert.equal(up({ models: ["anthropic/claude-opus"], search: true }, secrets).code, undefined)
})

test("a reply that needs the user's device ends with what to look up", async () => {
  const { store } = memoryStore()
  const bodies: any[] = []
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    bodies.push(JSON.parse(String(init.body)))
    const calls = [
      { index: 0, id: "c1", function: { name: "calculate", arguments: '{"expression":"250 * 2"}' } },
      { index: 1, id: "c2", function: { name: "convert_currency", arguments: '{"amount":250}' } },
    ]
    return new Response(sse(chunk("Let me check."), { choices: [{ delta: { tool_calls: calls }, finish_reason: "tool_calls" }] }, "[DONE]"))
  }) as typeof fetch
  const calculate = { type: "function", function: { name: "calculate", description: "Sums", parameters: { type: "object", properties: { expression: { type: "string" } }, required: ["expression"] } } }
  const { json } = await api(store, "POST", "/api/jobs", { input: { ...input, tools: [calculate, lookup], effort: "low" }, secrets: { openrouterKey: "sk-or-mine" } })
  await runJob(json.id, { openrouterKey: "sk-or-mine" }, { store, env: env({}) })
  assert.equal(bodies.length, 1)
  assert.deepEqual([bodies[0].reasoning, bodies[0].tools.length], [{ effort: "low" }, 2])

  const { json: job } = await api(store, "GET", `/api/jobs/${json.id}`)
  // Its remark isn't an answer, the sum is already done, and only the lookup is left.
  assert.deepEqual([job.status, job.text, job.activity], ["done", "", ["Calculated"]])
  assert.deepEqual(job.handover.calls, [{ id: "c2", name: "convert_currency", args: '{"amount":250}' }])
  assert.deepEqual(job.handover.messages.map((m: any) => [m.role, m.tool_call_id]), [["assistant", undefined], ["tool", "c1"]])
})

test("when an answer is written again, the app is given all of it", async () => {
  const { store } = memoryStore()
  const id = newJobId()
  await store.set(`job/${id}`, { status: "running", text: "Four.", thinking: "", rev: 1, updated: Date.now() } satisfies JobRecord)
  const text = async (query: string) => (await api(store, "GET", `/api/jobs/${id}?${query}`)).json.text
  assert.equal(await text("text=5"), "Four.") // it had 5 characters of the first version
  assert.equal(await text("text=2&rev=1"), "ur.")
})

test("a job that fails partway gives back what it had done", async () => {
  const { store } = memoryStore()
  let asked = 0
  globalThis.fetch = (async () => {
    if (asked++) return new Response('{"error":{"message":"Rate limited: per-day"}}', { status: 429 })
    return new Response(sse({ choices: [{ delta: { tool_calls: [{ index: 0, id: "c1", function: { name: "calculate", arguments: '{"expression":"2+2"}' } }] }, finish_reason: "tool_calls" }] }, "[DONE]"))
  }) as typeof fetch
  const calculate = { type: "function", function: { name: "calculate", description: "Sums", parameters: { type: "object", properties: { expression: { type: "string" } }, required: ["expression"] } } }
  const { json } = await api(store, "POST", "/api/jobs", { input: { ...input, tools: [calculate] }, secrets: { openrouterKey: "sk-or-mine" } })
  await runJob(json.id, { openrouterKey: "sk-or-mine" }, { store, env: env({}) })
  const { json: job } = await api(store, "GET", `/api/jobs/${json.id}`)
  assert.deepEqual([job.status, job.code, job.activity], ["error", 429, ["Calculated"]])
  assert.deepEqual([job.handover.calls, job.handover.messages.map((m: any) => m.role)], [[], ["assistant", "tool"]])
})
