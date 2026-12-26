// The Agency's roster and briefs (static files made by scripts/import-agents.ts), and bringing the
// right specialist into whichever part of the app is asking.
import type { AgentIndex, AgentInfo } from "./agents"
import { type Area, pickSpecialist, type Specialist, specialistRules } from "./specialists"

let index: Promise<AgentIndex> | undefined
export function loadIndex() {
  index ??= fetch("/agents/index.json").then((r) => {
    if (!r.ok) throw new Error("Couldn't load the agents.")
    return r.json() as Promise<AgentIndex>
  })
  index.catch(() => (index = undefined))
  return index
}

const briefs = new Map<string, Promise<string>>()
export function loadBrief(slug: string) {
  if (!briefs.has(slug))
    briefs.set(
      slug,
      fetch(`/agents/${encodeURIComponent(slug)}.md`).then((r) => {
        if (!r.ok) throw new Error("Couldn't load that agent's brief.")
        return r.text()
      }),
    )
  const p = briefs.get(slug)!
  p.catch(() => briefs.delete(slug))
  return p
}

/** Chosen in place of a specialist: just the assistant. */
export const NOBODY = "nobody"

export interface Choice {
  /** Whether to pick somebody without being asked (Settings → Specialists). */
  auto: boolean
  /** Who the user chose, or NOBODY. */
  chosen?: string
  /** Who did the last one. */
  current?: string
}

export interface Expert {
  who: Specialist
  /** Their part of the instructions. */
  rules: string
}

/** Longest a message waits for a specialist. They help, but an answer matters more. */
const PATIENCE_MS = 4_000

export const asSpecialist = (a: AgentInfo): Specialist => ({ slug: a.slug, name: a.name, ...(a.emoji ? { emoji: a.emoji } : {}) })

/** The specialist for a request and what the AI is told about them; undefined when nobody fits. */
export async function specialistFor(request: string, area: Area, choice: Choice): Promise<Expert | undefined> {
  if (choice.chosen === NOBODY || (!choice.chosen && !choice.auto)) return undefined
  const found = (async () => {
    const { agents } = await loadIndex()
    const agent = choice.chosen ? agents.find((a) => a.slug === choice.chosen) : pickSpecialist(agents, request, area, choice.current)
    return agent && { who: asSpecialist(agent), rules: specialistRules(agent, await loadBrief(agent.slug)) }
  })().catch(() => undefined)
  return Promise.race([found, new Promise<undefined>((r) => setTimeout(r, PATIENCE_MS))])
}

/** Instructions with a specialist's part added, if there is one. */
export const withExpert = (instructions: string, expert: Expert | undefined) => (expert ? `${instructions}\n\n${expert.rules}` : instructions)
