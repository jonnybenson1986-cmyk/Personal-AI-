// Measures the assistant: asks it questions whose answers can be checked by rule (eval-cases.ts),
// once as Chat used to send them (just the question, to whichever free model comes up) and once as
// it works now. The second runs the app's own code: triage, model choice, instructions, tools and
// self-check. Goes through a deployed site, on free models.
//
//   npm run eval -- https://personalaitools.netlify.app              both ways
//   npm run eval -- https://personalaitools.netlify.app --now        only as it works now
//   npm run eval -- https://personalaitools.netlify.app --answers    prints the answers too
//
// Takes a minute or two. Uses 8 requests for the old way and about 15 to 20 for the new one, out
// of the 50 a day that free accounts get. Answers vary from run to run, so look at the pattern.
import { modelCaller, modelParams } from "../netlify/shared/caller.ts"
import { type ChatTarget, runChat } from "../netlify/shared/chat.ts"
import { charBudget } from "../netlify/shared/orchestrate.ts"
import type { ToolResult } from "../netlify/shared/toolloop.ts"
import { toolNames, toolSpecs } from "../src/lib/chattools.ts"
import { fitMessages, inputBudget } from "../src/lib/history.ts"
import { AUTO_MODEL, contextWindow, filterOpenRouterModels, rememberWindows, uptimeOf } from "../src/lib/models.ts"
import { systemPrompt } from "../src/lib/prompt.ts"
import { effortFor, pickModels, triage } from "../src/lib/router.ts"
import { runTool } from "../src/lib/toolrun.ts"
import type { Turn } from "../src/lib/types.ts"
import { type Case, CASES, type Facts } from "./eval-cases.ts"

const site = (process.argv[2] ?? "").replace(/\/+$/, "")
if (!/^https?:\/\//.test(site)) throw new Error("Usage: npm run eval -- https://your-site.netlify.app [--now] [--answers]")
const flag = (name: string) => process.argv.includes(`--${name}`)

// The app asks its own site for pages ("/api/read?url=…"); here that has to be spelled out.
const realFetch = globalThis.fetch
globalThis.fetch = ((url, init) => realFetch(typeof url === "string" && url.startsWith("/") ? site + url : url, init)) as typeof fetch

const TIME_LIMIT_MS = 100_000
const post = (body: unknown, signal: AbortSignal) => fetch("/api/openrouter/v1/chat/completions", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal })

interface Outcome {
  answer: string
  model?: string
  did?: string[]
  requests: number
}

/** The question on its own, with any file in front of it. */
async function before(c: Case, signal: AbortSignal): Promise<Outcome> {
  const content = [c.file ? `<file name="${c.file.name}">\n${c.file.text}\n</file>` : "", c.ask].filter(Boolean).join("\n\n")
  const res = await post({ model: AUTO_MODEL, messages: [{ role: "user", content }] }, signal)
  const body = (await res.json()) as { model?: string; error?: { message: string }; choices?: { message?: { content?: string } }[] }
  if (body.error) throw new Error(body.error.message)
  return { answer: body.choices?.[0]?.message?.content ?? "", model: body.model, requests: 1 }
}

/** The question the way Chat sends it: the same steps as `respond` in store.ts. */
async function now(c: Case, facts: Facts, signal: AbortSignal): Promise<Outcome> {
  const { level, smallTalk } = triage({ text: c.ask, fileChars: c.file?.text.length })
  const tools = toolNames({ smallTalk, lookups: true, memory: true, cowork: false, repo: false, cut: false, otherChats: false, comparing: false })
  const models = pickModels(AUTO_MODEL, level, { tools: tools.length > 0 }, list)
  const room = Math.min(...models.map((id) => contextWindow(id) ?? Infinity))
  const window = Number.isFinite(room) ? room : undefined
  const system = systemPrompt({ now: facts.today, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, locale: "en-GB", level, smallTalk, tools, notes: c.notes })
  const attachments = c.file ? [{ id: "f", name: c.file.name, mediaType: "text/plain", data: Buffer.from(c.file.text).toString("base64") }] : []
  const turn: Turn = { id: "t", text: c.ask, attachments, replies: [], createdAt: Date.now() }
  const { messages } = fitMessages(system, [], turn, { id: AUTO_MODEL }, inputBudget(window))

  const into: ChatTarget = { text: "", thinking: "" }
  let requests = 0
  const call = modelCaller({
    post: (body) => (requests++, post(body, signal)),
    params: modelParams(models[0], models.slice(1), effortFor(level, models[0], list)),
    signal,
    progress: async () => {},
    patience: 30,
  })
  await runChat({ messages, tools: toolSpecs(tools), check: level === "deep", budget: charBudget(window) }, into, {
    call,
    changed: () => {},
    use: async (c, args): Promise<ToolResult> => {
      // These two write to the app's storage, which there isn't any of here.
      if (c.name === "remember") return { text: "Kept.", did: "Remembered something" }
      if (c.name === "save_file") return { text: `Saved as ${args.path} in their Cowork files.`, did: `Saved ${args.path}` }
      return runTool(c, args, { conversationId: "eval", chats: [], attachments, githubToken: "", signal })
    },
  })
  return { answer: into.text, model: into.servedBy, did: into.activity, requests }
}

interface Row extends Partial<Outcome> {
  name: string
  fault?: string
  seconds: number
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Asks every question one way, starting them a little apart: free models allow about 20 requests a minute. */
const run = (gap: number, ask: (c: Case, signal: AbortSignal) => Promise<Outcome>) =>
  Promise.all(
    CASES.map(async (c, i): Promise<Row> => {
      await wait(i * gap)
      const started = Date.now()
      const seconds = () => (Date.now() - started) / 1000
      try {
        const got = await ask(c, AbortSignal.timeout(TIME_LIMIT_MS))
        return { name: c.name, ...got, fault: got.answer.trim() ? c.fault(got.answer, facts) : "no answer", seconds: seconds() }
      } catch (e) {
        return { name: c.name, fault: `couldn't be run: ${e instanceof Error ? e.message : e}`, seconds: seconds() }
      }
    }),
  )

function show(title: string, rows: Row[]) {
  const passed = rows.filter((r) => !r.fault).length
  console.log(`\n${title}: ${passed} of ${rows.length} right, ${rows.reduce((n, r) => n + (r.requests ?? 0), 0)} requests`)
  for (const r of rows) {
    console.log(`  ${r.fault ? "✗" : "✓"} ${r.name.padEnd(18)} ${r.seconds.toFixed(1).padStart(5)}s  ${(r.model ?? "").padEnd(44)} ${r.fault ?? r.did?.join(", ") ?? ""}`)
    if (flag("answers") && r.answer) console.log(r.answer.trim().replace(/^/gm, "      "))
  }
  return passed
}

const rates = (await (await fetch("https://api.frankfurter.dev/v1/latest?base=GBP&symbols=USD")).json().catch(() => ({}))) as { rates?: { USD?: number } }
const facts: Facts = { today: new Date(), rate: rates.rates?.USD }
const catalogue = (await (await fetch("/api/openrouter/v1/models")).json()) as { data: Parameters<typeof filterOpenRouterModels>[0] }
// How well each one is working, as the app looks it up (providers.ts).
const list = await Promise.all(
  filterOpenRouterModels(catalogue.data).map(async (m) => {
    const page = m.id === AUTO_MODEL ? undefined : await fetch(`https://openrouter.ai/api/v1/models/${m.id}/endpoints`).then((r) => r.json(), () => undefined)
    return { ...m, up: uptimeOf(page) }
  }),
)
rememberWindows(list)

const old = flag("now") ? undefined : await run(700, before)
const was = old && show("Before (just the question)", old)
const rows = await run(6_000, (c, signal) => now(c, facts, signal))
const is = show("Now (instructions, tools, routing, self-check)", rows)
console.log(`\n${was === undefined ? "" : `Before: ${was} of ${CASES.length}. `}Now: ${is} of ${CASES.length}.`)
if ([...(old ?? []), ...rows].some((r) => r.fault?.startsWith("couldn't be run"))) process.exitCode = 1
