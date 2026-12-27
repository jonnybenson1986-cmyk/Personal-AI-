// Adds ECC's agents (github.com/affaan-m/ECC, MIT; kept in .claude/agents for coding sessions) to
// the app's roster in public/agents, as a division of their own. Reads them as data only. Run by
// scripts/import-agents.ts, or on its own:
//
//   node --experimental-strip-types scripts/ecc-agents.ts
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { type AgentIndex, type AgentInfo, agentInfo, ECC } from "../src/lib/agents.ts"

const root = join(import.meta.dirname, "..")
const REPO = "https://github.com/affaan-m/ECC"

const CASED: Record<string, string> = Object.fromEntries(
  ["C++", "C#", "F#", "E2E", "GAN", "HarmonyOS", "PHP", "PR", "PyTorch", "FastAPI", "RAG", "SEO", "TDD", "TypeScript", "GDScript", "MLE", "A11y"].map((w) => [w.toLowerCase(), w]),
)
Object.assign(CASED, { of: "of", cpp: "C++", csharp: "C#", fsharp: "F#", opensource: "Open Source", a11y: "Accessibility" })
const EMOJI: [RegExp, string][] = [
  [/build|resolver/, "🔧"],
  [/security|sanitizer/, "🛡️"],
  [/architect|planner/, "📐"],
  [/network|homelab/, "🛜"],
  [/marketing|seo/, "📣"],
  [/doc|comment/, "📚"],
  [/test|tdd|e2e/, "🧪"],
  [/review|analyzer|evaluator|hunter|explorer|miner/, "🔍"],
  [/simplifier|cleaner|optimizer/, "🧹"],
]

const titled = (slug: string) => slug.split("-").map((w) => CASED[w] ?? w[0].toUpperCase() + w.slice(1)).join(" ")

/** Their descriptions also tell Claude Code when to call them, which means nothing in the app. */
const plain = (text: string) =>
  text
    .replace(/\s+(Use (PROACTIVELY |proactively |immediately |for all |when |after |before |for )|MUST BE USED|Triggered by|Invoke when|Proactively reviews)[\s\S]*$/, "")
    .replace(/^"|"$/g, "")
    .trim() || text

/** Rules every one of them starts with, among them not to write code. The app has its own. */
const withoutDefence = (brief: string) => brief.replace(/^## Prompt Defense Baseline\n[\s\S]*?(?=^(?!- |\s*$))/m, "").trim()

export function addEccAgents(out: string) {
  const from = join(root, ".claude", "agents")
  const commit = readFileSync(join(root, ".claude", "ecc", "README.md"), "utf8").match(/commit `([0-9a-f]{40})`/)![1]
  const file = join(out, "index.json")
  const index = JSON.parse(readFileSync(file, "utf8")) as AgentIndex
  for (const a of index.agents) if (a.division === ECC) rmSync(join(out, `${a.slug}.md`), { force: true })
  const others = index.agents.filter((a) => a.division !== ECC)
  const taken = new Set(others.map((a) => a.name.toLowerCase()))

  const ours: AgentInfo[] = []
  for (const name of readdirSync(from).filter((f) => f.endsWith(".md")).sort()) {
    const slug = name.slice(0, -3)
    const parsed = agentInfo(`${ECC}-${slug}`, ECC, readFileSync(join(from, name), "utf8"))
    if (!parsed) throw new Error(`Can't read ${name}`)
    const title = titled(slug)
    const { info } = parsed
    ours.push({
      slug: info.slug,
      division: ECC,
      name: taken.has(title.toLowerCase()) ? `${title} (ECC)` : title,
      description: plain(info.description),
      emoji: EMOJI.find(([p]) => p.test(slug))?.[1] ?? "🤖",
      // Some are written as a list: ["Read", "Grep"].
      ...(info.tools ? { tools: info.tools.map((t) => t.replace(/[["'\]]/g, "").trim()).filter(Boolean) } : {}),
    })
    if (existsSync(join(out, `${info.slug}.md`))) throw new Error(`Two agents are called ${info.slug}`)
    writeFileSync(join(out, `${info.slug}.md`), `# ${title}\n\n${withoutDefence(parsed.body)}\n`)
  }

  index.agents = [...others, ...ours]
  index.divisions = { ...index.divisions, [ECC]: { label: "Coding (ECC)", color: "#F5C400" } }
  index.source.also = [{ repo: REPO, commit, license: "MIT", division: ECC }]
  writeFileSync(file, JSON.stringify(index))

  const license = join(out, "LICENSE.md")
  const theirs = readFileSync(license, "utf8").split("\n\n---\n\n")[0].trimEnd()
  writeFileSync(license, `${theirs}\n\n---\n\nThe agents whose files start with \`${ECC}-\` come from ECC (${REPO}),\ncommit ${commit}, under the MIT License:\n\n${readFileSync(join(root, ".claude", "ecc", "LICENSE"), "utf8")}`)
  return ours.length
}

if (process.argv[1]?.endsWith("ecc-agents.ts")) console.log(`Added ${addEccAgents(join(root, "public", "agents"))} agents from ECC.`)
