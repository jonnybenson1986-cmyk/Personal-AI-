// Works out what each agent's brief is about: the words it uses that others don't. The app uses
// them to match requests to specialists (src/lib/specialists.ts). Adds `keywords` to
// public/agents/index.json. Run by scripts/import-agents.ts, or on its own:
//
//   node --experimental-strip-types scripts/agent-keywords.ts
import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { type AgentIndex, ECC } from "../src/lib/agents.ts"
import { stem, terms } from "../src/lib/specialists.ts"

const PER_AGENT = 36
/** Words about being an agent at all, not about any one job. */
const GENERIC = new Set(
  "agent identity mission rule critical workflow process step deliverable template success metric communication style learning memory expertise capability advanced core technical example instruction reference personality role experience remember default requirement always never ensure provide include using based specific level quality real high low key value user team project system tool data result review report check every across without within before after each when what name type number total true false null string const return function import export class public private void int var let async await div span http https www com md todo tbd yes".split(" ").map(stem),
)

export function addKeywords(dir: string) {
  const file = join(dir, "index.json")
  const index = JSON.parse(readFileSync(file, "utf8")) as AgentIndex
  // ECC's are brought in by name (src/lib/specialists.ts), so they don't need any.
  const agents = index.agents.filter((a) => a.division !== ECC)
  const words = agents.map((a) => {
    // Code samples are about syntax, not about the job.
    const brief = readFileSync(join(dir, `${a.slug}.md`), "utf8").replace(/^(```+|~~~+)[\s\S]*?^\1[^\n]*$/gm, " ")
    const counts = new Map<string, { n: number; as: string }>()
    for (const raw of brief.toLowerCase().match(/[\p{L}][\p{L}\p{N}+#]*/gu) ?? []) {
      const [t] = terms(raw)
      if (!t || GENERIC.has(t) || t.length > 24) continue
      const c = counts.get(t)
      if (c) c.n++
      else counts.set(t, { n: 1, as: raw })
    }
    return counts
  })
  const spread = new Map<string, number>()
  for (const counts of words) for (const t of counts.keys()) spread.set(t, (spread.get(t) ?? 0) + 1)
  agents.forEach((a, i) => {
    a.keywords = [...words[i]]
      // Twice at least, and not something half the roster talks about.
      .filter(([t, c]) => c.n >= 2 && spread.get(t)! <= agents.length * 0.25)
      .map(([t, c]) => ({ as: c.as, score: (1 + Math.log(c.n)) * Math.log(agents.length / spread.get(t)!) }))
      .sort((x, y) => y.score - x.score)
      .slice(0, PER_AGENT)
      .map((k) => k.as)
  })
  writeFileSync(file, JSON.stringify(index))
  return agents.length
}

if (process.argv[1]?.endsWith("agent-keywords.ts")) console.log(`Keywords added for ${addKeywords(join(import.meta.dirname, "..", "public", "agents"))} agents.`)
