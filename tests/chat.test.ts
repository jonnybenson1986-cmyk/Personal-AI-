import assert from "node:assert/strict"
import { test } from "node:test"
import { modelCaller, modelParams } from "../netlify/shared/caller.ts"
import { type ChatDeps, type ChatInput, type ChatTarget, plainFaults, reviewMessages, runChat } from "../netlify/shared/chat.ts"
import { readShape, readyJson } from "../netlify/shared/json.ts"
import { readStream, type StreamTarget } from "../netlify/shared/stream.ts"
import { CALCULATE, ModelError, type ToolCall, toolSpec } from "../netlify/shared/toolloop.ts"

const blank = (): ChatTarget => ({ text: "", thinking: "" })
const ask = (content = "Work it out", more: Partial<ChatInput> = {}): ChatInput => ({ messages: [{ role: "system", content: "Be good." }, { role: "user", content }], budget: 100_000, ...more })

type Answer = string | Error | { text?: string; notice?: string; calls?: [string, string][] }

/** A model giving these answers in turn, and what it was sent. */
function deps(answers: Answer[], use: ChatDeps["use"] = async () => ({ text: "4", did: "Calculated" })) {
  const sent: { messages: any[]; shape?: string; mayCall?: boolean }[] = []
  const d: ChatDeps = {
    call: async (messages, into, _tools, mayCall, shape) => {
      sent.push({ messages: structuredClone(messages) as any[], shape: shape?.name, mayCall })
      const a = answers.shift()
      if (a === undefined) throw new Error("asked more than expected")
      if (a instanceof Error) throw a
      const { text = "", notice, calls = [] } = typeof a === "string" ? { text: a } : a
      into.text += text
      into.notice = notice
      return { toolCalls: calls.map(([name, args], i): ToolCall => ({ id: `c${sent.length}${i}`, name, args })) }
    },
    use,
    changed: () => {},
  }
  return { d, sent }
}
const verdict = (...problems: string[]) => JSON.stringify({ reasoning: "I worked it out.", problems })

test("an easy question is one request; a hard one is checked as well", async () => {
  const easy = blank()
  const one = deps(["Four."])
  await runChat(ask(), easy, one.d)
  assert.deepEqual([easy.text, one.sent.length, easy.activity], ["Four.", 1, undefined])

  const hard = blank()
  const two = deps(["Four.", verdict()])
  await runChat(ask("2 + 2?", { check: true }), hard, two.d)
  assert.deepEqual([hard.text, two.sent.length, hard.checking], ["Four.", 2, undefined])
  assert.deepEqual(hard.activity, ["Checked the answer"])
  assert.equal(two.sent[1].shape, "review")
  assert.match(two.sent[1].messages[1].content, /<question>\n2 \+ 2\?\n<\/question>[\s\S]*<answer>\nFour\.\n<\/answer>/)
})

test("a mistake the check finds is corrected before the answer stands", async () => {
  const into = blank()
  const { d, sent } = deps(["Five.", verdict("It should be four."), "Four."])
  await runChat(ask("2 + 2?", { check: true }), into, d)
  assert.equal(into.text, "Four.")
  assert.equal(into.rev, 1) // the first answer is cleared from the screen
  assert.deepEqual(into.activity, ["Checked the answer and corrected it"])
  assert.equal(sent[2].messages.at(-2).content, "Five.")
  assert.match(sent[2].messages.at(-1).content, /- It should be four\./)
})

test("a check that fails never costs the answer, and is never claimed", async () => {
  for (const trouble of [new ModelError("Busy", 429), "I think it's fine"]) {
    const into = blank()
    const { d } = deps(["Four.", trouble, ...(typeof trouble === "string" ? ["Still not JSON"] : [])])
    await runChat(ask("2 + 2?", { check: true }), into, d)
    assert.deepEqual([into.text, into.activity, into.checking], ["Four.", undefined, undefined])
  }
  // The same goes for a correction that can't be made.
  const into = blank()
  await runChat(ask("2 + 2?", { check: true }), into, deps(["Five.", verdict("Wrong."), new ModelError("Busy", 503)]).d)
  assert.equal(into.text, "Five.")
  // Being stopped is different: it ends everything.
  await assert.rejects(runChat(ask("2 + 2?", { check: true }), blank(), deps(["Four.", new DOMException("Stopped", "AbortError")]).d), { name: "AbortError" })
})

test("an answer that's cut off is carried on to its end", async () => {
  const into = blank()
  const { d, sent } = deps([{ text: "One, two, ", notice: "The response hit the length limit." }, { text: "three, ", notice: "The connection ended before the reply was finished." }, "four."])
  await runChat(ask(), into, d)
  assert.deepEqual([into.text, into.notice, into.rev], ["One, two, three, four.", undefined, undefined])
  assert.match(sent[1].messages.at(-1).content, /exactly where you stopped/)
  // If it can't be, what there is stays, and says it's short. Half an answer isn't sent for checking.
  const short = blank()
  const stuck = deps([{ text: "One, ", notice: "The response hit the length limit." }, new ModelError("Busy", 429)])
  await runChat(ask("Count", { check: true }), short, stuck.d)
  assert.deepEqual([short.text, short.notice, stuck.sent.length], ["One, ", "The response hit the length limit.", 2])
})

test("broken JSON and unfinished code blocks are seen without asking anyone", async () => {
  assert.deepEqual(plainFaults('Here:\n```json\n{"a": 1}\n```\nand\n```js\nlet a = {\n```'), [])
  assert.match(plainFaults("```json\n{a: 1}\n```")[0], /isn't valid JSON/)
  assert.deepEqual(plainFaults('```json\n{"a": 1, ...}\n```'), [])
  assert.match(plainFaults("```js\nlet a = 1")[0], /never closed/)
  const into = blank()
  await runChat(ask("Give me JSON"), into, deps(["```json\n{a: 1}\n```", '```json\n{"a": 1}\n```']).d)
  assert.equal(into.text, '```json\n{"a": 1}\n```')
})

test("a reply that needs the user's device stops there, with everything needed to go on", async () => {
  const tools = [CALCULATE, toolSpec("read_file", "Opens a file", { path: { type: "string" } }, ["path"])]
  const into = blank()
  const first = deps([{ text: "Let me look.", calls: [["calculate", '{"expression":"2+2"}'], ["read_file", '{"path":"a.md"}']] }], async (c) => (c.name === "read_file" ? undefined : { text: "4", did: "Calculated" }))
  const input = ask("What's in a.md?", { tools, check: true })
  const handover = (await runChat(input, into, first.d))!
  assert.equal(into.text, "")
  assert.deepEqual(into.activity, ["Calculated"])
  assert.deepEqual(handover.calls.map((c) => c.name), ["read_file"])
  assert.deepEqual(handover.messages.map((m: any) => m.role), ["assistant", "tool"])

  // The app adds what it found, and the next stretch finishes the answer and has it checked.
  const next = deps(["It says hello.", verdict()])
  const rest = blank()
  assert.equal(await runChat({ ...input, messages: [...input.messages, ...handover.messages, { role: "tool", tool_call_id: handover.calls[0].id, content: "hello" }] }, rest, next.d), undefined)
  assert.equal(rest.text, "It says hello.")
  // The check is given the question and what was found, not just the answer.
  assert.match(next.sent[1].messages[1].content, /What's in a\.md\?[\s\S]*<looked_up>\n4\n\nhello\n<\/looked_up>/)
  const seen = reviewMessages([{ role: "user", content: [{ type: "image_url" }, { type: "text", text: "What is this?" }] }], "A cat", 10_000)
  assert.match(seen[1].content, /\[picture\]\nWhat is this\?/)
})

test("JSON is asked for again, saying what was wrong with it", async () => {
  const shape = { name: "x", schema: { type: "object" as const, properties: { n: { type: "number" as const } }, required: ["n"] } }
  const replies = ['{"n":"two"}', 'Sorry: {"n":2}']
  const asked: any[][] = []
  const value = await readyJson([{ role: "user", content: "Count" }], shape, async (m, into) => void (asked.push(m as any[]), (into.text = replies.shift()!)), () => ({ text: "" }))
  assert.deepEqual(value, { n: 2 })
  assert.match(asked[1].at(-1).content, /"n" should be a number, not string/)
  assert.deepEqual(readShape("no", shape), { problem: "there was no JSON object in the reply" })
})

// ---- asking one model, and getting past what goes wrong

const sse = (...events: unknown[]) => new Response(events.map((e) => `data: ${typeof e === "string" ? e : JSON.stringify(e)}\n\n`).join(""))
const say = (content: string, model = "a:free") => sse({ model, choices: [{ delta: { content }, finish_reason: "stop" }] }, "[DONE]")
const no = (status: number, message: string) => new Response(JSON.stringify({ error: { message } }), { status, headers: { "retry-after": "0" } })

function caller(answers: (Response | Error)[], params = modelParams("a:free", ["b:free"], "low"), more: { search?: boolean } = {}) {
  const bodies: any[] = []
  const call = modelCaller({
    post: async (body) => {
      bodies.push(body)
      const a = answers.shift()
      if (!a) throw new Error("asked more than expected")
      if (a instanceof Error) throw a
      return a
    },
    params,
    signal: new AbortController().signal,
    progress: async () => {},
    patience: 0,
    ...more,
  })
  return { call, bodies }
}
const into = (): StreamTarget => ({ text: "", thinking: "" })
const TOOL = [CALCULATE]

test("a request names its models, thinking level, tools and shape", async () => {
  assert.deepEqual(modelParams("a", ["a", "b", "c", "d"], "high"), { model: "a", models: ["a", "b", "c"], reasoning: { effort: "high" } })
  assert.deepEqual(modelParams("a"), { model: "a" })
  const { call, bodies } = caller([say("Hi"), say("Hi"), say("{}")], undefined, { search: true })
  await call([], into(), TOOL)
  await call([], into(), TOOL, false)
  await call([], into(), undefined, false, { name: "plan", schema: { type: "object" } })
  assert.deepEqual([bodies[0].model, bodies[0].models, bodies[0].reasoning, bodies[0].tool_choice], ["a:free", ["a:free", "b:free"], { effort: "low" }, undefined])
  assert.deepEqual(bodies[0].tools.map((t: any) => t.type), ["function", "openrouter:web_search"])
  // Told to answer now: no searching either.
  assert.deepEqual([bodies[1].tools.length, bodies[1].tool_choice], [1, "none"])
  assert.equal(bodies[2].tools, undefined)
  assert.deepEqual(bodies[2].response_format, { type: "json_schema", json_schema: { name: "plan", strict: true, schema: { type: "object" } } })
})

test("one tool can be asked for by name, until a model turns that down", async () => {
  const { call, bodies } = caller([say("Hi"), no(400, "tool_choice is not supported by this provider"), say("Hi"), say("Hi")])
  await call([], into(), TOOL, "calculate")
  await call([], into(), TOOL, "calculate")
  await call([], into(), TOOL, "calculate")
  const named = { type: "function", function: { name: "calculate" } }
  assert.deepEqual(bodies.map((b) => b.tool_choice), [named, named, undefined, undefined])
  assert.ok(bodies.every((b) => b.tools?.length === 1))
})

test("work with several stages gets more goes, and the check still sees the user's question", async () => {
  const lookups = (n: number): Answer[] => Array.from({ length: n }, (_, i) => ({ calls: [["calculate", `{"expression":"${i}+1"}`]] }))
  const count = async (long: boolean) => {
    const { d, sent } = deps([...lookups(30), "Done"])
    // Told to stop, the model answers.
    const { call } = d
    d.call = async (m, t, tools, mayCall, shape) => (mayCall === false ? ((t.text += "Done"), sent.push({ messages: [] }), { toolCalls: [] }) : call(m, t, tools, mayCall, shape))
    const target = blank()
    await runChat(ask("Build it", { tools: [CALCULATE], long, budget: 1_000_000 }), target, d)
    assert.equal(target.text, "Done")
    return sent.length
  }
  assert.deepEqual([await count(false), await count(true)], [8, 19])

  const { d, sent } = deps(["From memory.", { calls: [["calculate", '{"expression":"2+2"}']] }, "Four.", verdict()])
  await runChat(ask("What's 2 + 2 these days?", { tools: [CALCULATE], first: "calculate", check: true }), blank(), d)
  assert.match(sent[3].messages[1].content, /<question>\nWhat's 2 \+ 2 these days\?\n<\/question>/)
})

test("what a model can't take is left out from then on", async () => {
  const { call, bodies } = caller([no(404, "No endpoints found that support tool use"), no(400, "Unsupported reasoning effort"), say("Hi"), no(400, "response_format is not supported"), say("{}")])
  const got = into()
  await call([], got, TOOL)
  await call([], into(), TOOL, true, { name: "x", schema: {} })
  assert.equal(got.text, "Hi")
  assert.deepEqual(bodies.map((b) => [!!b.tools, !!b.reasoning, !!b.response_format]), [[true, true, false], [false, true, false], [false, false, false], [false, false, true], [false, false, false]])
})

test("when the first model fails or says nothing, the next one is asked", async () => {
  for (const trouble of [[sse("[DONE]")], [sse({ error: { message: "Upstream died", code: 502 } })], [no(503, "Down"), no(503, "Down")], [new TypeError("network")]]) {
    const { call, bodies } = caller([...trouble, say("Hello", "b:free")])
    const got = into()
    await call([], got)
    assert.deepEqual([got.text, got.servedBy], ["Hello", "b:free"])
    assert.deepEqual([bodies[0].model, bodies.at(-1).model, bodies.at(-1).models], ["a:free", "b:free", ["b:free", "a:free"]])
  }
  // With only one model, a reply that breaks off is asked for again; one turned down twice isn't.
  const alone = caller([sse({ error: { message: "Died" } }), say("Hello")], modelParams("a"))
  await alone.call([], into())
  assert.equal(alone.bodies.length, 2)
  const refused = caller([no(503, "Down"), no(503, "Down")], modelParams("a"))
  await assert.rejects(refused.call([], into()), /Down/)
})

test("some failures aren't worth asking again about", async () => {
  for (const [status, message] of [[401, "OpenRouter refused the site's key."], [402, "Insufficient credits"], [403, "Not allowed"], [429, "Rate limit exceeded: free-models-per-day. Add 10 credits"]] as const) {
    const { call, bodies } = caller([no(status, message)])
    await assert.rejects(call([], into()), (e: unknown) => e instanceof ModelError && e.code === status)
    assert.equal(bodies.length, 1, message)
  }
  // Nor is one that has already started answering: the two would run together.
  const { call, bodies } = caller([sse({ choices: [{ delta: { content: "Half" } }] }, { error: { message: "Died" } })])
  await assert.rejects(call([], into()), /Died/)
  assert.equal(bodies.length, 1)
})

test("reasoning is put back together to be returned, and citations are kept", async () => {
  const piece = (reasoning_details: unknown[]) => ({ choices: [{ delta: { reasoning_details } }] })
  const got = into()
  const { reasoning } = await readStream(
    sse(
      piece([{ type: "reasoning.text", index: 0, text: "First " }]),
      piece([{ type: "reasoning.text", index: 0, text: "this." }]),
      piece([{ type: "reasoning.text", index: 0, signature: "sig" }]),
      piece([{ type: "reasoning.encrypted", index: 1, data: "AAA" }]),
      { choices: [{ delta: { content: "Hi", annotations: [{ type: "url_citation", url_citation: { url: "https://bbc.co.uk/a", title: "News" } }, { type: "url_citation", url_citation: { url: "https://bbc.co.uk/a", title: "News" } }] } }] },
      "[DONE]",
    ).body!,
    got,
    async () => {},
  )
  assert.deepEqual(reasoning, [{ type: "reasoning.text", index: 0, text: "First this.", signature: "sig" }, { type: "reasoning.encrypted", index: 1, data: "AAA" }])
  assert.equal(got.thinking, "First this.")
  assert.deepEqual(got.sources, [{ title: "News", url: "https://bbc.co.uk/a" }])
})

test("when the AI gives out partway, what it had looked up isn't lost", async () => {
  const busy = new ModelError("Rate limited", 429)
  const { d } = deps([{ calls: [["calculate", '{"expression":"2+2"}']] }, busy])
  await assert.rejects(runChat(ask("2 + 2?", { tools: [CALCULATE] }), blank(), d), (e: ModelError) => {
    assert.equal(e, busy)
    assert.deepEqual((e.trail as { role: string }[]).map((m) => m.role), ["assistant", "tool"])
    return true
  })
  // Nothing done yet: nothing to keep.
  await assert.rejects(runChat(ask(), blank(), deps([new ModelError("Busy", 429)]).d), (e: ModelError) => e.trail === undefined)
})
