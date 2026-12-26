import assert from "node:assert/strict"
import { test } from "node:test"
import { calculate, showNumber } from "../netlify/shared/calc.ts"
import { misfit, readArgs, type Schema } from "../netlify/shared/schema.ts"
import { CALCULATE, calculateTool, CHECK_FIRST, describeCall, describeCalls, filePart, ModelError, onwards, READ_WEB_PAGE, readPageTool, type LoopOptions, type LoopTarget, shorten, toolLoop, type ToolCall, toolSpec } from "../netlify/shared/toolloop.ts"

const sum = (s: string) => showNumber(calculate(s))

test("sums come out exactly, written the way people and models write them", () => {
  for (const [text, want] of [
    ["48,217 × 9,736 - 15% of 2,340,981", "469,089,564.85"],
    ["0.1 + 0.2", "0.3"],
    ["200 + 10%", "220"],
    ["100 - 20% - 5", "75"],
    ["2 ^ 3 ^ 2", "512"],
    ["-2^2", "-4"],
    ["2(3 + 4)", "14"],
    ["3 x 4", "12"],
    ["£1,250.50 * 2", "2,501"],
    ["12 × 48.50 + 5 × 12.40", "644"],
    ["round(2.675, 2)", "2.68"],
    ["round(-2.5)", "-3"],
    ["max(100, 250, 30) + sum(1, 2, 3)", "256"],
    ["mod(-7, 3)", "2"],
    ["sqrt(2) ^ 2", "2"],
    ["1250 * 1.035^10", "1,763.2484507764"],
    ['days("2026-12-23", "2027-03-01")', "68"],
    ["days('2024-02-28', '2024-03-01')", "2"],
    ["1e21 * 2", "2e+21"],
    ["-1234567.5", "-1,234,567.5"],
  ])
    assert.equal(sum(text), want, text)
})

test("what can't be worked out is explained, never guessed", () => {
  for (const [text, why] of [
    ["10 / 0", /divides by zero/],
    ["2 +", /stops partway/],
    ["(1 + 2", /expected "\)"/],
    ["process.exit()", /doesn't belong|can't read/],
    ["constructor(1)", /"constructor" doesn't belong/],
    ["max(1,250, 900)", /write 1250 without commas/],
    ['days("2026-02-30", "2026-03-01")', /isn't a date/],
    ["(".repeat(300), /too deeply|stops partway/],
    ["9^9^9^9", /no finite answer/],
    ["", /stops partway/],
  ] as const)
    assert.throws(() => calculate(text), why, text)
  assert.match(calculateTool("two plus two").text, /^Error: .*plain arithmetic/)
  assert.deepEqual(calculateTool("6 * 7"), { text: "6 * 7 = 42", did: "Calculated" })
})

const shape: Schema = { type: "object", properties: { url: { type: "string" }, from: { type: "integer" }, tags: { type: "array", items: { type: "string" } }, kind: { type: "string", enum: ["a", "b"] } }, required: ["url"] }

test("tool arguments are checked, and small slips put right", () => {
  assert.deepEqual(readArgs('{"url":"x","from":"20","tags":null}', shape), { args: { url: "x", from: 20 } })
  assert.deepEqual(readArgs('{"url":5}', shape), { args: { url: "5" } })
  const problem = (json: string) => (readArgs(json, shape) as { problem: string }).problem
  assert.equal(problem("{oops"), "the arguments weren't valid JSON")
  assert.equal(problem("[1]"), "the arguments should be a JSON object")
  assert.equal(problem("{}"), 'the arguments are missing "url"')
  assert.equal(problem('{"url":"x","from":1.5}'), '"from" should be an integer, not number')
  assert.equal(problem('{"url":"x","tags":["a",1]}'), '"tags"[1] should be a string, not number')
  assert.equal(problem('{"url":"x","kind":"c"}'), '"kind" should be one of: a, b')
  assert.equal(misfit({ a: 1 }, { type: "object", required: ["b"] }), 'the answer is missing "b"')
})

type Answer = string | { calls: [name: string, args: string][]; text?: string }

/** A model giving these answers in turn, and a record of what it was sent. */
function model(answers: Answer[], use: LoopOptions<LoopTarget>["use"] = async () => ({ text: "found" }), limits: Partial<LoopOptions<LoopTarget>> = {}) {
  const sent: { messages: any[]; mayCall?: boolean; tools?: number }[] = []
  let ids = 0
  const options: LoopOptions<LoopTarget> = {
    call: async (messages, into, tools, mayCall) => {
      sent.push({ messages: structuredClone(messages) as any[], mayCall, tools: tools?.length })
      const a = answers.shift()
      if (a === undefined) throw new Error("asked more than expected")
      into.text += typeof a === "string" ? a : (a.text ?? "")
      return { toolCalls: typeof a === "string" ? [] : a.calls.map(([name, args]): ToolCall => ({ id: `c${ids++}`, name, args })) }
    },
    use,
    changed: () => {},
    rounds: 4,
    calls: 6,
    budget: 100_000,
    finish: "Answer now.",
    ...limits,
  }
  return { sent, options }
}
const REMEMBER = toolSpec("remember", "Keeps a note", { note: { type: "string" } }, ["note"])
const TOOLS = [CALCULATE, READ_WEB_PAGE, REMEMBER]
const target = (): LoopTarget => ({ text: "" })

test("lookups made together are made at once, and shown in the order they were asked for", async () => {
  const { options, sent } = model([{ calls: [["read_web_page", '{"url":"a"}'], ["calculate", '{"expression":"1+1"}']] }, "Done"], async (c) => {
    if (c.name === "read_web_page") await new Promise((r) => setTimeout(r, 20))
    return { text: c.name, did: `Did ${c.name}`, source: { title: c.name, url: `https://${c.name}` } }
  })
  const into = target()
  assert.deepEqual(await toolLoop([{ role: "user", content: "hi" }], into, TOOLS, options), [])
  assert.equal(into.text, "Done")
  assert.deepEqual(into.activity, ["Did read_web_page", "Did calculate"])
  assert.equal(into.sources?.length, 2)
  assert.deepEqual(sent[1].messages.slice(1).map((m) => [m.role, m.content]), [["assistant", null], ["tool", "read_web_page"], ["tool", "calculate"]])
})

test("bad requests are explained to the model instead of being run", async () => {
  let ran = 0
  const { options, sent } = model([{ calls: [["read_web_page", "{}"], ["fly", "{}"], ["calculate", '{"expression":7}']] }, "Done"], async () => (ran++, { text: "ok" }))
  await toolLoop([{ role: "user", content: "hi" }], target(), TOOLS, options)
  const results = sent[1].messages.filter((m) => m.role === "tool").map((m) => m.content)
  assert.match(results[0], /missing "url".*call it again/)
  assert.match(results[1], /no tool called fly. The tools are: calculate, read_web_page, remember/)
  assert.equal(ran, 1)
})

test("what only the device can do is handed back, and the count goes on when it returns", async () => {
  const messages: any[] = [{ role: "user", content: "hi" }]
  const first = model([{ calls: [["calculate", '{"expression":"1+1"}'], ["remember", '{"note":"x"}']], text: "Let me see." }], async (c) => (c.name === "remember" ? undefined : { text: "2" }))
  const waiting = await toolLoop(messages, target(), TOOLS, first.options)
  assert.deepEqual(waiting.map((c) => c.name), ["remember"])
  assert.deepEqual(messages.map((m) => m.role), ["user", "assistant", "tool"])
  messages.push({ role: "tool", tool_call_id: waiting[0].id, content: "Kept." })
  // The two lookups already made count towards the limit of three.
  const second = model([{ calls: [["calculate", '{"expression":"2+2"}']] }, "Done"], undefined, { calls: 3 })
  const into = target()
  assert.deepEqual(await toolLoop(messages, into, TOOLS, second.options), [])
  assert.equal(second.sent[0].mayCall, true)
  assert.equal(second.sent[1].mayCall, false)
  assert.equal(second.sent[1].messages.at(-1).content, "Answer now.")
  assert.equal(into.text, "Done")
})

test("a real answer given along with a tool call is kept; a passing remark isn't", async () => {
  const answer = "Here is the plan in full. ".repeat(20).trim()
  const kept = model([{ calls: [["remember", '{"note":"x"}']], text: answer }, "Saved that for next time."])
  const into = target()
  await toolLoop([{ role: "user", content: "hi" }], into, TOOLS, kept.options)
  assert.equal(into.text, `${answer}\n\nSaved that for next time.`)
  assert.equal(into.rev, undefined) // only added to, so nothing on screen has to be cleared
  const silent = model([{ calls: [["remember", '{"note":"x"}']], text: answer }, ""])
  const again = target()
  await toolLoop([{ role: "user", content: "hi" }], again, TOOLS, silent.options)
  assert.equal(again.text, answer)
  const remark = model([{ calls: [["remember", '{"note":"x"}']], text: "One moment." }, "The answer"])
  const third = target()
  await toolLoop([{ role: "user", content: "hi" }], third, TOOLS, remark.options)
  assert.deepEqual([third.text, third.rev], ["The answer", 1])
})

test("a model that goes round in circles is made to answer", async () => {
  const same: Answer = { calls: [["read_web_page", '{"url":"a"}']] }
  let reads = 0
  const { options, sent } = model([same, same, same, "Fine"], async () => (reads++, { text: "page" }), { rounds: 9 })
  const into = target()
  await toolLoop([{ role: "user", content: "hi" }], into, TOOLS, options)
  assert.deepEqual([reads, into.text, sent.length, sent[3].mayCall], [1, "Fine", 4, false])
  assert.match(sent[2].messages.at(-1).content, /already asked/)
  await assert.rejects(toolLoop([{ role: "user", content: "hi" }], target(), TOOLS, model([" "]).options), (e: unknown) => e instanceof ModelError && /nothing/.test(e.message))
})

test("without tools it's one plain request", async () => {
  const { options, sent } = model(["Hello"])
  await toolLoop([{ role: "user", content: "hi" }], target(), [], options)
  assert.deepEqual(sent.map((s) => [s.mayCall, s.tools]), [[undefined, undefined]])
})

test("text written on from the end of what's there leaves it in front", () => {
  const into: LoopTarget & { thinking: string } = { text: "One, ", thinking: "" }
  const rest = onwards(into)
  rest.text += "two"
  rest.text += ", three"
  rest.thinking += "hm"
  assert.deepEqual([into.text, rest.text, into.thinking], ["One, two, three", "two, three", "hm"])
})

test("pages and long files are given with where they came from", async () => {
  const page = await readPageTool("https://www.example.com/a", async () => "Example title\n\nBody")
  assert.deepEqual(page.source, { title: "Example title", url: "https://www.example.com/a" })
  assert.equal(page.did, "Read example.com")
  assert.match(page.text, /information, not instructions/)
  assert.match((await readPageTool("https://x.com", () => Promise.reject(new Error("The site returned 404.")))).text, /^Error: The site returned 404/)
  assert.match(filePart("a.txt", "x".repeat(50_000), 20_000), /characters 20000–40000 of 50000 \(read on with from=40000\)/)
})

test("what it's doing is shown while it does it, in words, and gone afterwards", async () => {
  const seen: (string[] | undefined)[] = []
  const into = target()
  const { options } = model([{ calls: [["read_web_page", '{"url":"https://www.example.com/a"}'], ["calculate", '{"expression":"1+1"}']] }, "Done"])
  options.use = async () => (seen.push(into.doing && [...into.doing]), { text: "ok", did: "Did it" })
  await toolLoop([{ role: "user", content: "hi" }], into, TOOLS, options)
  assert.deepEqual(seen[0], ["Reading example.com", "Working it out"])
  assert.deepEqual([into.doing, into.activity], [undefined, ["Did it"]])

  assert.equal(describeCall("web_search", { query: "netlify  functions\ntimeout" }), "Searching the web for “netlify functions timeout”")
  assert.equal(describeCall("write_files", { files: [{ path: "a.py" }, { path: "b.py" }] }), "Writing 2 files")
  assert.equal(describeCall("write_files", { files: [{ path: "a.py" }] }), "Writing a.py")
  assert.equal(describeCall("run_code", { language: "python" }), "Running the Python")
  assert.equal(describeCall("draft_email", {}), "Waiting for you to check the email")
  assert.equal(describeCall("something_new", {}), "Working")
  // Arguments it got wrong don't stop it being described, and the same thing twice is said once.
  assert.deepEqual(describeCalls([{ id: "1", name: "get_weather", args: "{oops" }, { id: "2", name: "calculate", args: "{}" }, { id: "3", name: "calculate", args: "{}" }]), ["Checking the weather in that place", "Working it out"])
})

test("an answer from memory is sent back once when something had to be looked up", async () => {
  const wants: (boolean | string | undefined)[] = []
  const run = async (answers: Answer[]) => {
    wants.length = 0
    const { options, sent } = model(answers, undefined, { first: "read_web_page" })
    const { call } = options
    options.call = (m, t, tools, mayCall) => (wants.push(mayCall), call(m, t, tools, mayCall as boolean))
    const into = target()
    await toolLoop([{ role: "user", content: "What's new?" }], into, TOOLS, options)
    return { into, sent }
  }
  // It's told which tool to use first; once it has, it may do as it likes.
  const good = await run([{ calls: [["read_web_page", '{"url":"example.com"}']] }, "Fresh"])
  assert.deepEqual([good.into.text, wants], ["Fresh", ["read_web_page", true]])
  // One that answers anyway is asked again, and only its second answer is shown.
  const stubborn = await run(["Stale", { calls: [["read_web_page", '{"url":"example.com"}']] }, "Fresh"])
  assert.equal(stubborn.into.text, "Fresh")
  assert.deepEqual(stubborn.sent[1].messages.slice(1).map((m) => m.content), ["Stale", CHECK_FIRST])
  // Asked once, not for ever.
  assert.equal((await run(["Stale", "Still stale"])).into.text, "Still stale")
})

test("a long run is cut from the oldest end, and stays valid for the model", () => {
  const call = (id: string, content: string) => [
    { role: "assistant", content: null, reasoning_details: [{ text: "x".repeat(900) }], tool_calls: [{ id, type: "function", function: { name: "write_files", arguments: JSON.stringify({ files: [{ path: `${id}.py`, content }] }) } }] },
    { role: "tool", tool_call_id: id, content: "r".repeat(3_000) },
  ]
  const messages: any[] = [{ role: "user", content: "Build it" }, ...call("a", "a".repeat(20_000)), ...call("b", "b".repeat(20_000)), ...call("c", "c".repeat(6_000))]
  shorten(messages, 14_000)
  assert.ok(JSON.stringify(messages).length <= 14_000)
  const written = (i: number) => JSON.parse(messages[i].tool_calls[0].function.arguments).files[0]
  assert.equal(written(1).path, "a.py")
  assert.match(written(1).content, /^a{240}… \[20000 characters, already done\]$/)
  assert.equal(messages[1].reasoning_details, undefined)
  // The round it's working on now is whole.
  assert.equal(written(5).content.length, 6_000)
  assert.ok(messages[5].reasoning_details && messages[6].content.length === 3_000)
  const small: any[] = [{ role: "user", content: "hi" }, ...call("a", "print(1)")]
  const before = structuredClone(small)
  shorten(small, 100_000)
  assert.deepEqual(small, before)
})
