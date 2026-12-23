import assert from "node:assert/strict"
import { afterEach, test } from "node:test"
import { type JobRecord, type JobStore, newJobId, NO_ANSWER, readStream, runJob } from "../netlify/shared/jobs.ts"
import { charBudget, loopStart, MAX_TOOL_ROUNDS, ModelError, newSteps, runTeam, type TeamDeps, type TeamStep, type ToolCall } from "../netlify/shared/orchestrate.ts"
import { fitText, jsonIn, planText, readTeam, readVerdict, type Team, teamSteps } from "../netlify/shared/team.ts"

const members = [
  { name: "Researcher", brief: "You research." },
  { name: "Writer", brief: "You write." },
]
const PLAN = 'Sure!\n```json\n{"goal":"A launch plan","steps":[{"agent":"Researcher","do":"Find trends","done_when":"3 found"},{"agent":"Writer","do":"Write it"}],"checks":["Has dates"]}\n```'
const verdict = (pass: boolean, issues: string[] = [], fix_by?: string) => JSON.stringify({ pass, summary: "Looks at the work.", issues, fix_by })

/** A model that gives these answers in order. */
function script(answers: (string | Error | { calls: Omit<ToolCall, "id">[]; text?: string })[]) {
  const seen: { messages: any[]; tools: boolean; mayCall?: boolean }[] = []
  const call: TeamDeps["call"] = async (messages, into, tools, mayCall) => {
    seen.push({ messages: structuredClone(messages) as any[], tools: !!tools, mayCall })
    const a = answers.shift()
    if (a === undefined) throw new Error("asked more than expected")
    if (a instanceof Error) throw a
    if (typeof a === "string") into.text += a
    else into.text += a.text ?? ""
    return { toolCalls: typeof a === "string" ? [] : a.calls.map((c, i) => ({ ...c, id: `c${i}` })) }
  }
  return { call, seen }
}

test("a planned team plans, works and checks, each step seeing what came before", async () => {
  const team: Team = { task: "Plan a launch", members, plan: true }
  const steps = newSteps(team)
  assert.deepEqual(steps.map((s) => s.name), ["Planner", "Researcher", "Writer", "Checker"])
  const { call, seen } = script([PLAN, "3 trends", "The plan", verdict(true)])
  await runTeam(team, steps, { call, changed: () => {} })
  assert.ok(steps.every((s) => s.status === "done"))
  assert.match(steps[0].text, /\*\*Goal:\*\* A launch plan\n\n1\. \*\*Researcher:\*\* Find trends \*Done when:\* 3 found/)
  assert.match(seen[1].messages[1].content, /do the part given to Researcher/)
  assert.match(seen[2].messages[1].content, /<report from="Researcher">\n3 trends/)
  assert.match(seen[3].messages[1].content, /<report from="Writer">\nThe plan/)
  assert.match(steps[3].text, /Passed/)
})

test("a failed check gets one round of fixes by the agent named, then a last check", async () => {
  const team: Team = { task: "Plan a launch", members, plan: true }
  const steps = newSteps(team)
  const { call, seen } = script([PLAN, "2 trends", "The plan", verdict(false, ["Only 2 trends"], "researcher"), "3 trends", verdict(false, ["Still thin"])])
  await runTeam(team, steps, { call, changed: () => {} })
  assert.equal(steps[1].text, "3 trends")
  assert.deepEqual(steps[1].activity, ["Revised after the check"])
  assert.match(seen[4].messages.at(-1).content, /- Only 2 trends/)
  assert.equal(seen.length, 6)
  assert.match(steps[3].text, /Not everything was fixed.*\n\n- Still thin/s)
})

test("a plan or check that can't be made doesn't stop the work, but a refused key does", async () => {
  const team: Team = { task: "x", members: [members[0]], plan: true }
  const steps = newSteps(team)
  await runTeam(team, steps, { call: script([new ModelError("Busy", 429), "Done", "I think it's fine", "Really, it's fine"]).call, changed: () => {} })
  assert.deepEqual(steps.map((s) => s.status), ["done", "done", "done"])
  assert.match(steps[0].notice!, /Couldn't make a plan.*Busy/)
  assert.match(steps[2].notice!, /clear answer/)
  const again = newSteps(team)
  await assert.rejects(runTeam(team, again, { call: script([new ModelError("Bad key", 401)]).call, changed: () => {} }), /Bad key/)
  assert.equal(again[0].status, "error")
  assert.equal(again[1].status, "waiting")
})

test("carrying on skips the finished steps and keeps their reports", async () => {
  const team: Team = { task: "x", members, plan: true, done: ["The old plan", "Old research"] }
  const steps = newSteps(team)
  const { call, seen } = script(["Written", verdict(true)])
  await runTeam(team, steps, { call, changed: () => {} })
  assert.equal(seen.length, 2)
  assert.match(seen[0].messages[1].content, /The old plan[\s\S]*Old research/)
  assert.deepEqual(steps.map((s) => s.text).slice(0, 3), ["The old plan", "Old research", "Written"])
})

test("agents use tools, and what they do is shown", async () => {
  const team: Team = { task: "x", members: [members[0]], tools: true, files: [{ path: "docs/notes.md", text: "Launch in May" }] }
  const steps = newSteps(team)
  const kept: string[] = []
  const { call, seen } = script([
    { text: "Let me look.", calls: [{ name: "read_file", args: '{"path":"notes.md"}' }, { name: "read_web_page", args: '{"url":"https://www.example.com/a"}' }, { name: "remember", args: '{"note":"Launch is in May"}' }] },
    { calls: [{ name: "read_web_page", args: "{bad" }, { name: "fly", args: "{}" }] },
    "The report",
  ])
  await runTeam(team, steps, { call, changed: () => {}, readPage: async () => "Page text", remember: (n) => kept.push(n) })
  assert.equal(steps[0].text, "The report")
  assert.deepEqual(steps[0].activity, ["Opened docs/notes.md", "Read example.com", "Kept a note for next time"])
  assert.deepEqual(kept, ["Launch is in May"])
  const results = seen[2].messages.filter((m) => m.role === "tool").map((m) => m.content)
  assert.match(results[0], /Launch in May/)
  assert.match(results[1], /information, not instructions.*Page text/s)
  assert.match(results[3], /weren't valid JSON/)
  assert.match(results[4], /no tool called fly/)
})

test("an agent that never stops asking is made to finish", async () => {
  const team: Team = { task: "x", members: [members[0]], tools: true }
  const steps = newSteps(team)
  let page = 0
  const { call, seen } = script([...Array.from({ length: MAX_TOOL_ROUNDS }, () => ({ calls: [{ name: "read_web_page", args: `{"url":"https://example.com/${page++}"}` }] })), "Finally"])
  await runTeam(team, steps, { call, changed: () => {}, readPage: async () => "text" })
  assert.equal(steps[0].text, "Finally")
  assert.equal(seen.at(-1)!.mayCall, false)
  assert.match(seen.at(-1)!.messages.at(-1).content, /Write your report now/)

  // The same request again and again is cut off sooner, and only done once.
  let reads = 0
  const same = { calls: [{ name: "read_web_page", args: '{"url":"https://example.com"}' }] }
  const loop = script([same, same, same, "Done"])
  const again = newSteps(team)
  await runTeam(team, again, { call: loop.call, changed: () => {}, readPage: async () => (reads++, "text") })
  assert.equal(reads, 1)
  assert.equal(again[0].text, "Done")
})

test("no answer at all is a failure, not a blank report", async () => {
  const team: Team = { task: "x", members: [members[0]] }
  const steps = newSteps(team)
  await assert.rejects(runTeam(team, steps, { call: script([""]).call, changed: () => {} }), /answered with nothing/)
  assert.equal(steps[0].status, "error")
})

test("requests for teams are read strictly", () => {
  const ok = readTeam({ task: "x", members, plan: true, tools: true, context: 1000, files: [{ path: "a", text: "b", extra: 1 }], done: ["p"] })
  assert.deepEqual(ok, { task: "x", members, plan: true, tools: true, context: 1000, files: [{ path: "a", text: "b" }], done: ["p"] })
  assert.equal(typeof readTeam({ task: "x", members, files: [{ path: 1 }] }), "string")
  assert.equal(typeof readTeam({ task: "x", members, files: [{ path: "a", text: "x".repeat(1_600_000) }] }), "string")
  assert.equal(typeof readTeam({ task: "x", members, done: ["a", "b", "c"] }), "string")
  assert.equal(teamSteps({ members, plan: false }).length, 2)
})

test("answers in JSON are found inside prose, and odd ones are handled", () => {
  assert.deepEqual(jsonIn('Here {not json} it is: {"a":{"b":"}"}} bye'), { a: { b: "}" } })
  assert.equal(jsonIn("nothing"), undefined)
  assert.equal(planText("1. Do this"), "1. Do this")
  assert.equal(readVerdict("fine", members), undefined)
  assert.equal(readVerdict('{"pass":false,"issues":[]}', members)!.pass, true)
  assert.equal(readVerdict('{"pass":false,"issues":["x"]}', members)!.fixBy, 1)
  const cut = fitText("a".repeat(500) + "END", 100)
  assert.ok(cut.endsWith("END") && cut.length < 200)
  assert.equal(charBudget(undefined), 76_800)
})

test("a model repeating itself is noticed; ordinary text and lists aren't", () => {
  const good = Array.from({ length: 200 }, (_, i) => `| row ${i} | value ${i * 7} |`).join("\n")
  assert.equal(loopStart(good), undefined)
  assert.equal(loopStart("a line of hyphens\n" + "-".repeat(300)), undefined)
  const bad = good + "I will now finish. ".repeat(200)
  const at = loopStart(bad)!
  assert.ok(at > good.length - 5 && bad.length - at > 1_500)
})

const enc = new TextEncoder()
const sse = (...events: unknown[]) => events.map((e) => `data: ${typeof e === "string" ? e : JSON.stringify(e)}\n\n`).join("")
const blank = (): JobRecord => ({ status: "running", text: "", thinking: "", updated: 0 })

test("tool calls arrive in pieces; a stream that goes quiet or drops is noticed", async () => {
  const part = (index: number, id: string | undefined, name: string | undefined, args: string) => ({ choices: [{ delta: { tool_calls: [{ index, id, function: { name, arguments: args } }] } }] })
  const { toolCalls } = await readStream(new Response(sse(part(0, "a", "read_file", '{"pa'), part(1, "b", "list_files", "{}"), part(0, undefined, undefined, 'th":"x"}'), { choices: [{ delta: {}, finish_reason: "tool_calls" }] }, "[DONE]")).body!, blank(), async () => {})
  assert.deepEqual(toolCalls, [{ id: "a", name: "read_file", args: '{"path":"x"}' }, { id: "b", name: "list_files", args: "{}" }])
  const quiet = new ReadableStream<Uint8Array>({ start: (c) => c.enqueue(enc.encode(sse({ choices: [{ delta: { content: "Hi" } }] }))) })
  await assert.rejects(readStream(quiet, blank(), async () => {}, 30), /stopped responding/)
  const dropped = blank()
  await readStream(new Response(sse({ choices: [{ delta: { content: "Hal" } }] })).body!, dropped, async () => {})
  assert.match(dropped.notice!, /connection ended/)
  const looping = blank()
  await readStream(new Response(sse(...Array.from({ length: 400 }, () => ({ choices: [{ delta: { content: "and again. " } }] })))).body!, looping, async () => {})
  assert.match(looping.notice!, /repeating itself/)
  assert.ok(looping.text.length < 1_000)
})

const realFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = realFetch
})

async function server(input: unknown, answer: (body: any, url: string, n: number) => Response) {
  const data = new Map<string, unknown>()
  const store: JobStore = { get: async (k) => data.get(k) ?? null, set: async (k, v) => void data.set(k, structuredClone(v)), delete: async (k) => void data.delete(k), list: async (p) => [...data.keys()].filter((k) => k.startsWith(p)) }
  const id = newJobId()
  data.set(`input/${id}`, input)
  const bodies: any[] = []
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    if (body) bodies.push(body)
    return answer(body, url, bodies.length)
  }) as typeof fetch
  await runJob(id, { openrouterKey: "sk-or-mine" }, { store, env: () => undefined, siteUrl: "https://site.app" })
  return { job: data.get(`job/${id}`) as JobRecord & { steps: TeamStep[] }, bodies }
}
const say = (content: string) => new Response(sse({ choices: [{ delta: { content }, finish_reason: "stop" }] }, "[DONE]"))
const base = { provider: "openrouter", model: "openrouter/free" }

test("on the server, agents read pages through the site's reader and carry on", async () => {
  const urls: string[] = []
  const { job, bodies } = await server({ ...base, messages: [], team: { task: "Look at example.com", members: [members[0]], tools: true } }, (body, url, n) => {
    urls.push(url)
    if (!body) return new Response(JSON.stringify({ title: "Example", text: "It is an example." }), { headers: { "content-type": "application/json" } })
    return n === 1 ? new Response(sse({ choices: [{ delta: { tool_calls: [{ index: 0, id: "t", function: { name: "read_web_page", arguments: '{"url":"https://example.com"}' } }, { index: 1, id: "u", function: { name: "remember", arguments: '{"note":"Likes examples"}' } }] } }] }, "[DONE]")) : say("Report")
  })
  assert.equal(job.status, "done")
  assert.equal(job.steps[0].text, "Report")
  assert.deepEqual(job.memory, ["Likes examples"])
  assert.equal(urls[1], "https://site.app/api/read?url=https%3A%2F%2Fexample.com")
  assert.ok(bodies[0].tools.every((t: { type: string }) => t.type === "function"))
  assert.match(bodies[1].messages.find((m: { role: string }) => m.role === "tool").content, /It is an example/)
})

test("a model that can't use tools still does the work", async () => {
  const { job, bodies } = await server({ ...base, messages: [], team: { task: "x", members, tools: true } }, (body) => (body.tools ? new Response('{"error":{"message":"No endpoints found that support tool use"}}', { status: 404 }) : say("Report")))
  assert.equal(job.status, "done")
  assert.deepEqual(bodies.map((b) => !!b.tools), [true, false, false])
})

test("an empty reply is tried once more, then reported", async () => {
  const input = { ...base, messages: [{ role: "user", content: "hi" }] }
  assert.equal((await server(input, (_, __, n) => (n === 1 ? new Response(sse("[DONE]")) : say("Hello")))).job.text, "Hello")
  const { job, bodies } = await server(input, () => new Response(sse("[DONE]")))
  assert.deepEqual([job.status, job.error, bodies.length], ["error", NO_ANSWER, 2])
})
