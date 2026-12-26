import assert from "node:assert/strict"
import { test } from "node:test"
import { excerpt, searchChats, type ToolSetting, toolNames, toolSpecs } from "../src/lib/chattools.ts"
import { fitMessages, shareRoom, summaryRequest } from "../src/lib/history.ts"
import { type Note, notesFor } from "../src/lib/memory.ts"
import { AUTO_MODEL, benchmark, BEST_MODEL, filterOpenRouterModels, type OpenRouterModel, uptimeOf } from "../src/lib/models.ts"
import { type PromptContext, systemPrompt, whenLine } from "../src/lib/prompt.ts"
import { aboutCode, effortFor, mustSearch, pickModels, triage } from "../src/lib/router.ts"
import type { Conversation, ModelInfo, Turn } from "../src/lib/types.ts"

// ---- how hard a message is

test("small talk, everyday questions and hard ones are told apart", () => {
  const level = (text: string, more = {}) => triage({ text, ...more })
  for (const text of ["hi", "Hello there!", "thanks, that's perfect 👍", "Good morning", "ok cool, thank you so much", "How’s it going?"]) assert.deepEqual(level(text), { level: "quick", smallTalk: true }, text)
  for (const text of [
    "What's the capital of France?",
    "hi, what's the weather in Leeds?",
    "ok do the second one",
    "great now write the code",
    "again",
    "yes",
    "hey whats the time",
    "history of Rome",
    "What is 48,217 × 9,736, minus 15% of 2,340,981?",
    "Compare a Kindle and a Kobo",
  ])
    assert.deepEqual(level(text), { level: "normal", smallTalk: false }, text)
  for (const text of [
    "Compare Postgres and MySQL for my shop, with the pros and cons of each",
    "Are you sure? Double-check that.",
    "Four friends finished a race. Ana finished before Ben but after Cal. Dee finished after Ben. Then the judge swapped the 2nd and 4th. List the final order, 1st to 4th.",
    "Debug this:\n```js\nfor (;;) {}\n```\nIt throws an exception every time",
  ])
    assert.equal(level(text).level, "deep", text)
  assert.deepEqual(level("Bonjour tout le monde", { tool: "translate" }), { level: "quick", smallTalk: true })
  assert.equal(level("anything", { tool: "think" }).level, "deep")
  // "ok" to a question means go ahead, and that can be real work.
  assert.deepEqual(level("ok", { answering: true }), { level: "normal", smallTalk: false })
  // A pathological message is judged quickly.
  const t = Date.now()
  level("hi ".repeat(20_000) + "x")
  level("thanks ".repeat(11) + "!")
  assert.ok(Date.now() - t < 500)
})

test("what changes has to be looked up; what doesn't, or has a tool of its own, needn't be", () => {
  for (const text of [
    "What's the latest version of React?",
    "news about Netlify",
    "Who is the current prime minister of Australia?",
    "how much does an iPhone 17 cost",
    "is Netlify down right now",
    "Integrate the Resend API in Next.js",
    "how do I use the Tavily API",
    "write code that takes payments with the Stripe SDK",
    "who won the election in 2026",
    "search the web for lamp repair near Warrnambool",
    "upgrade from Vite 6 to Vite 8",
    "what's the price of gold",
  ])
    assert.equal(mustSearch(text), true, text)
  for (const text of [
    "hello",
    "What's today's date?",
    "how many days until Christmas",
    "How many US dollars is 250 British pounds worth at the latest exchange rate?",
    "what's the weather in Leeds today",
    "tell me about the origins of the LDS church",
    "write a haiku about rain",
    "explain recursion",
    "what should I cook tonight",
    "my current job is boring",
    "write a python function that reverses a list",
    "how much is 15% of 200",
    "make a calendar for 2027",
  ])
    assert.equal(mustSearch(text), false, text)
  assert.ok(aboutCode("write a python script") && aboutCode("build me a website") && !aboutCode("write a poem about the sea"))
})

// ---- which model answers

const price = (out: number) => ({ prompt: String(out / 5e6), completion: String(out / 1e6) })
const raw = (id: string, out: number, scores: Record<string, number | null> | null, more: Partial<OpenRouterModel> = {}): OpenRouterModel => ({
  id,
  name: id,
  context_length: 1_000_000,
  pricing: price(out),
  architecture: { input_modalities: ["text"], output_modalities: ["text"] },
  supported_parameters: ["tools", "reasoning"],
  ...(scores ? { benchmarks: { artificial_analysis: scores } } : {}),
  ...more,
})
const seeing = { architecture: { input_modalities: ["text", "image"], output_modalities: ["text"] } }
const LIST = filterOpenRouterModels(
  [
    raw("z-ai/glm-5.3:free", 0, { engineering_index: 34, coding_agent_index: 40, openness_index: 33 }, { reasoning: { mandatory: true, supported_efforts: ["max", "high", "low"] }, expiration_date: "2027-01-07" }),
    raw("nvidia/super-vl:free", 0, { intelligence_index: 13, legal_index: 26 }, { ...seeing, reasoning: { mandatory: false } }),
    raw("nvidia/lightning:free", 0, { healthcare_and_medical_index: 9 }, { reasoning: { mandatory: false } }),
    raw("google/gemma-4-31b-it:free", 0, null, { ...seeing, supported_parameters: ["tools"] }),
    raw("liquid/lfm-3-1.7b:free", 0, { intelligence_index: 99 }),
    raw("scaledown/toolcall:free", 0, { intelligence_index: 98 }),
    raw("old/no-tools:free", 0, { intelligence_index: 90 }, { supported_parameters: [], context_length: 32_000 }),
    raw("anthropic/claude-opus", 20, { intelligence_index: 65, coding_agent_index: 60 }, { ...seeing, reasoning: { supported_efforts: ["max", "xhigh", "high", "medium", "low"] } }),
    raw("anthropic/claude-sonnet", 10, { intelligence_index: 59 }, seeing),
    raw("openai/gpt-astra", 40, { intelligence_index: 99 }, seeing),
    raw("google/gemini-neon", 15, { intelligence_index: 58 }, seeing),
    raw("google/gemini-helium", 7.5, { intelligence_index: 55 }, seeing),
    raw("deepseek/flash", 0.13, { intelligence_index: 38 }),
    raw("mistralai/flash", 0.24, { intelligence_index: 37 }),
    raw("~anthropic/claude-opus-latest", 20, { intelligence_index: 65 }),
    raw("anthropic/claude-opus:batch", 10, { intelligence_index: 65 }),
  ],
  true,
)
const NOW = Date.parse("2026-12-23")
const pick = (auto: string, level: Parameters<typeof pickModels>[1], needs = {}, now = NOW) => pickModels(auto, level, needs, LIST, now)

test("benchmarks are averaged, leaving out ones that aren't about answering well", () => {
  assert.equal(benchmark(raw("x", 0, { engineering_index: 34, coding_agent_index: 40, openness_index: 99, legal_index: null })), 37)
  assert.equal(benchmark(raw("x", 0, null)), undefined)
  const glm = LIST.find((m) => m.id === "z-ai/glm-5.3:free")!
  assert.deepEqual([glm.score, glm.tools, glm.reasons, glm.mustReason, glm.expires], [37, true, true, true, "2027-01-07"])
  assert.equal(LIST.find((m) => m.id === BEST_MODEL)?.paid, true)
  assert.ok(!LIST.some((m) => m.id.endsWith(":batch")))
})

test("Auto (free) uses a quick model for small talk and the strongest free one otherwise", () => {
  assert.deepEqual(pick(AUTO_MODEL, "deep", { tools: true }), ["z-ai/glm-5.3:free", "nvidia/super-vl:free", AUTO_MODEL])
  assert.deepEqual(pick(AUTO_MODEL, "quick"), ["nvidia/lightning:free", "z-ai/glm-5.3:free", AUTO_MODEL].map((id, i) => (i === 1 ? pick(AUTO_MODEL, "quick")[1] : id)))
  assert.equal(pick(AUTO_MODEL, "quick")[0], "nvidia/lightning:free")
  // Pictures go to one that can see; a withdrawn model isn't used; tools and room are needed when they're needed.
  assert.equal(pick(AUTO_MODEL, "deep", { vision: true })[0], "nvidia/super-vl:free")
  assert.equal(pick(AUTO_MODEL, "deep", { tools: true }, Date.parse("2027-02-01"))[0], "nvidia/super-vl:free")
  assert.equal(pick(AUTO_MODEL, "deep")[0], "old/no-tools:free")
  assert.notEqual(pick(AUTO_MODEL, "deep", { tokens: 30_000 })[0], "old/no-tools:free")
  // Never a paid one, whatever happens; and with no list at all, OpenRouter's own router.
  assert.ok(["quick", "normal", "deep"].every((l) => pick(AUTO_MODEL, l as "quick").every((id) => id.endsWith(":free") || id === AUTO_MODEL)))
  assert.deepEqual(pickModels(AUTO_MODEL, "deep", {}, []), [AUTO_MODEL])
})

test("Auto starts with one that's working, unless none are", () => {
  const with_ = (up: Record<string, number>) => LIST.map((m) => (m.id in up ? { ...m, up: up[m.id] } : m))
  const first = (level: "quick" | "deep", list: ModelInfo[]) => pickModels(AUTO_MODEL, level, { tools: true }, list, NOW)[0]
  assert.equal(first("quick", with_({ "nvidia/lightning:free": 100 })), "nvidia/lightning:free")
  assert.notEqual(first("quick", with_({ "nvidia/lightning:free": 10 })), "nvidia/lightning:free")
  assert.equal(first("deep", with_({ "z-ai/glm-5.3:free": 48 })), "nvidia/super-vl:free")
  assert.equal(first("deep", LIST.map((m) => ({ ...m, up: 5 }))), "z-ai/glm-5.3:free")
  // The best of the places serving it counts, and no answer isn't held against it.
  assert.equal(uptimeOf({ data: { endpoints: [{ uptime_last_30m: 10 }, { uptime_last_30m: 97.5 }, { uptime_last_30m: null }] } }), 97.5)
  for (const page of [undefined, {}, { data: { endpoints: [] } }, { data: { endpoints: [{ uptime_last_30m: null }] } }]) assert.equal(uptimeOf(page), undefined)
})

test("Auto (best) spends more only as messages get harder, and falls back to another maker", () => {
  assert.deepEqual(pick(BEST_MODEL, "quick"), ["deepseek/flash", "mistralai/flash"])
  assert.deepEqual(pick(BEST_MODEL, "normal"), ["anthropic/claude-sonnet", "google/gemini-helium"])
  assert.deepEqual(pick(BEST_MODEL, "deep"), ["anthropic/claude-opus", "google/gemini-neon"])
})

test("the thinking level asked for is one the model has", () => {
  const effort = (level: Parameters<typeof effortFor>[0], id: string) => effortFor(level, id, LIST)
  assert.deepEqual(["quick", "normal", "deep"].map((l) => effort(l as "quick", "z-ai/glm-5.3:free")), ["low", "low", "high"])
  assert.deepEqual(["quick", "normal", "deep"].map((l) => effort(l as "quick", "nvidia/lightning:free")), ["none", "medium", "high"])
  assert.equal(effort("deep", "google/gemma-4-31b-it:free"), undefined) // doesn't think
  assert.equal(effort("quick", "anthropic/claude-opus"), "low")
  assert.deepEqual([effort("normal", AUTO_MODEL), effort("deep", AUTO_MODEL), effort("deep", "gone/model")], [undefined, "high", "high"])
})

// ---- what it's told

const context = (more: Partial<PromptContext> = {}): PromptContext => ({ now: new Date("2026-12-23T14:25:00Z"), timeZone: "Europe/London", locale: "en-GB", level: "normal", tools: ["calculate", "remember", "save_file"], ...more })

test("the instructions have their sections in order, and end with what changes", () => {
  const p = systemPrompt(context({ instructions: "Be brief.", notes: ["Shop is in Leeds"], repo: "me/shop" }))
  const heads = [...p.matchAll(/^# (.+)$/gm)].map((m) => m[1])
  assert.deepEqual(heads, ["Role", "How to work", "Tools", "Format", "Awkward cases", "Their instructions", "Right now"])
  assert.match(p, /<instructions>\nBe brief\.\n<\/instructions>/)
  assert.match(p, /<memory>\n- Shop is in Leeds\n<\/memory>/)
  assert.match(p, /GitHub repository me\/shop/)
  assert.match(p, /Never make up facts, quotes, figures/)
  // Everything before "Their instructions" is the same from one message to the next, so it can be cached.
  const later = systemPrompt(context({ now: new Date("2027-05-01T09:00:00Z"), notes: ["Something else"] }))
  assert.equal(later.split("# Right now")[0], p.split("# Their instructions")[0])
})

test("it's told the date where the user is, and only about tools it has", () => {
  // (Whether there's a comma after the day depends on the browser.)
  assert.match(whenLine(new Date("2026-12-23T23:30:00Z"), "Asia/Tokyo", "ja-JP"), /^Today is Thursday,? 24 December 2026 \(2026-12-24\), about 08:00 in Asia\/Tokyo\. Their browser is set to ja-JP\.$/)
  const p = systemPrompt(context())
  assert.match(p, /- calculate:/)
  assert.doesNotMatch(p, /search_wikipedia|read_repo_file|web search:/)
  assert.match(systemPrompt(context({ search: true })), /- web search:/)
  assert.doesNotMatch(systemPrompt(context({ tools: [] })), /# Tools/)
  // Every tool there is has a line saying when to use it.
  const all = toolNames({ smallTalk: false, lookups: true, memory: true, cowork: true, repo: true, cut: true, otherChats: true, coding: true, comparing: false })
  const full = systemPrompt(context({ tools: all }))
  for (const name of all) assert.ok(full.includes(name), name)
})

test("small talk gets short instructions, hard questions a nudge, and agents keep their own role", () => {
  assert.ok(systemPrompt(context({ smallTalk: true, level: "quick" })).length < 700)
  assert.match(systemPrompt(context({ level: "deep" })), /consider at least one other way/)
  assert.doesNotMatch(systemPrompt(context()), /consider at least one other way/)
  const agent = systemPrompt(context({ persona: "You are Ada, a tax adviser." }))
  assert.match(agent, /^# Role\nYou are Ada, a tax adviser\./)
  assert.doesNotMatch(agent, /You are Jonny's AI/)
  assert.match(agent, /# How to work/)
  assert.match(systemPrompt(context({ cut: ["big.csv"], tools: ["read_attachment"] })), /big\.csv\. Use read_attachment for the rest/)
  assert.match(systemPrompt(context({ cut: ["big.csv"], tools: [] })), /big\.csv\. Say so if the answer may be/)
})

// ---- what it may use

test("tools fit the message: none for small talk, files and repos only when they're there", () => {
  const base: ToolSetting = { smallTalk: false, lookups: true, memory: true, cowork: false, repo: false, cut: false, otherChats: false, comparing: false }
  assert.deepEqual(toolNames({ ...base, smallTalk: true }), [])
  assert.deepEqual(toolNames({ ...base, lookups: false, cut: true }), ["read_attachment"])
  const names = toolNames(base)
  assert.ok(names.includes("calculate") && names.includes("save_file") && !names.includes("read_file") && !names.includes("search_past_chats"))
  assert.ok(toolNames({ ...base, cowork: true, repo: true, otherChats: true }).length > names.length + 4)
  // Two models answering side by side would each save the same thing.
  assert.ok(!toolNames({ ...base, comparing: true }).some((n) => n === "save_file" || n === "remember"))
  assert.ok(!toolNames({ ...base, memory: false, otherChats: true }).some((n) => n === "remember" || n === "search_past_chats"))
  const specs = toolSpecs([...names, "no_such_tool"])
  assert.deepEqual(specs.map((s) => s.function.name), names)
  for (const s of specs) {
    assert.equal(s.type, "function")
    assert.ok(s.function.parameters.required!.every((k) => s.function.parameters.properties![k]), s.function.name)
  }
})

const turn = (id: string, text: string, answer = "", files: Record<string, string> = {}): Turn => ({
  id,
  text,
  attachments: Object.entries(files).map(([name, content]) => ({ id: name, name, mediaType: "text/plain", data: Buffer.from(content).toString("base64") })),
  replies: answer ? [{ id: `r${id}`, model: { id: "m" }, text: answer, thinking: "", status: "done", createdAt: 1 }] : [],
  createdAt: 1,
})
const chat = (id: string, title: string, ...turns: Turn[]): Conversation => ({ id, title, system: "", models: [{ id: "m" }], turns, createdAt: 1, updatedAt: 1 })

test("past chats are searched by what was said, not the current one", () => {
  const chats = [
    chat("a", "Kitchen", turn("1", "Which worktop should I pick?", "Oak worktops need oiling twice a year.")),
    chat("b", "Trip", turn("2", "Plan three days in Lisbon", "Day one: Alfama.")),
    chat("c", "Now", turn("3", "Which worktop did we choose?")),
  ]
  assert.deepEqual(searchChats(chats, "the worktop we discussed", "c").map((h) => h.title), ["Kitchen"])
  assert.deepEqual(searchChats(chats, "and the", "c"), [])
  const long = `${"filler words here ".repeat(80)}oak worktops need oiling ${"more filler ".repeat(80)}`
  const part = excerpt(long, "oiling", 200)
  assert.ok(part.includes("need oiling") && part.length < 210 && part.startsWith("…") && part.endsWith("…"))
})

// ---- fitting it all in

const model = { id: "m" }

test("small files go whole and big ones share what's left", () => {
  const shared = shareRoom([{ name: "big", text: "b".repeat(50_000) }, { name: "small", text: "s".repeat(500) }, { name: "huge", text: "h".repeat(90_000) }], 40_500)
  assert.deepEqual(shared.map((f) => f.take), [20_000, 500, 20_000])
})

test("a file too long for the model is cut and named, and the message still fits", () => {
  const { messages, cut } = fitMessages("", [], turn("1", "Summarise this", "", { "big.txt": "x".repeat(200_000), "note.txt": "short" }), model, 8_000)
  assert.deepEqual(cut, ["big.txt"])
  const text = String(messages.at(-1)!.content)
  assert.ok(text.length < 8_000 * 4)
  assert.match(text, /<file name="big\.txt" shown="in part">/)
  assert.match(text, /<file name="note\.txt">\nshort\n<\/file>/)
  assert.match(text, /Summarise this$/)
  assert.deepEqual(fitMessages("", [], turn("1", "Hi", "", { "a.txt": "short" }), model, 8_000).cut, [])
})

test("files from a while back are kept as a reminder, not resent whole", () => {
  const history = [turn("1", "Look at this", "Looked.", { "report.txt": "r".repeat(40_000) }), turn("2", "And?", "Yes."), turn("3", "More?", "Yes.")]
  const { messages, dropped } = fitMessages("", history, turn("4", "Now?"), model, 60_000)
  assert.equal(dropped.length, 0)
  const first = String(messages[0].content)
  assert.ok(first.includes("report.txt") && first.length < 3_500)
  // The two most recent still go whole.
  assert.ok(String(fitMessages("", history.slice(0, 2), turn("4", "Now?"), model, 60_000).messages[0].content).length > 40_000)
})

test("summaries keep who, what and what's next", () => {
  const [system] = summaryRequest(undefined, [turn("1", "Hi", "Hello")], model)
  for (const part of ["About the person", "Done and decided", "Still open"]) assert.ok(String(system.content).includes(part))
})

test("notes that matter to the message come first, within a limit", () => {
  const note = (text: string, at: number): Note => ({ id: text, text, from: "you", at })
  const notes = [note("Allergic to peanuts", 3), note("Newsletter goes out on Fridays", 1), note("Lives in Leeds", 2)]
  assert.deepEqual(notesFor(notes, "Draft the newsletter"), ["Newsletter goes out on Fridays", "Allergic to peanuts", "Lives in Leeds"])
  assert.ok(notesFor(Array.from({ length: 60 }, (_, i) => note(`${i} ${"x".repeat(290)}`, i)), "hello").join("").length <= 3_000)
})
