// How hard a message is, and which models should answer it. Easy messages go to a quick model
// and hard ones to the strongest, judged by the benchmark scores in OpenRouter's own model
// list, so the choice keeps up as models come and go. Pure functions, unit tested.
import type { Effort } from "../../netlify/shared/caller.ts"
import { AUTO_MODEL, BEST_MODEL } from "./models.ts"
import type { ModelInfo } from "./types"

/** quick: chat and small rewrites. normal: most questions. deep: worth thinking through and checking. */
export type Level = "quick" | "normal" | "deep"

export interface Message {
  text: string
  /** Characters in attached files. */
  fileChars?: number
  repo?: boolean
  /** The AI tool picked from the + menu. */
  tool?: string
  /** The assistant's last reply asked something, so "ok" or "perfect" means go ahead. */
  answering?: boolean
}

// Greetings, thanks and the like: something said to open or close with, then only more of the same.
const OPENERS =
  "hi|hey|hello|hiya|yo|howdy|thanks|thank you|thx|ta|cheers|ok|okay|cool|great|nice|perfect|lovely|brilliant|awesome|amazing|wonderful|bye|goodbye|see you|good (?:morning|afternoon|evening|night)|morning|how are you|how's it going|what's up|lol|haha|got it|no worries|you too|that's (?:great|perfect|helpful|brilliant|lovely|all)|that (?:helps|helped|worked)"
const FILLERS = "there|again|all|everyone|mate|jonny|so much|very much|a lot|really|helpful|for (?:that|this|your help|the help|helping)|today|doing|and"
const SEPARATORS = "[\\s,.!?…\\p{Extended_Pictographic}\\uFE0F\\u200D]"
const SMALL_TALK = new RegExp(`^${SEPARATORS}*(?:${OPENERS})(?![\\p{L}\\p{N}])(?:${SEPARATORS}+(?:${OPENERS}|${FILLERS})(?![\\p{L}\\p{N}]))*${SEPARATORS}*$`, "iu")
/** Being asked outright to take care over it. */
const CAREFUL = /\b(think (hard|carefully|deeply|it through|about it)|step[- ]by[- ]step|are you sure|double[- ]?check|check (your|that|this|it)|verify|take your time)\b/i
const HARD_WORDS =
  /\b(prove|proof|derive|debug|refactor|optimi[sz]e|architect(ure)?|trade-?offs?|root cause|compare|evaluat\w+|analy[sz]\w+|critique|strateg\w+|forecast|calculate|work out|figure out|reason|algorithm|complexity|schema|diagnos\w+|pros and cons|business plan|legal|contract|tax|investment|solve|puzzle|estimate)\b/gi
const LINKED = /\b(if|then|each|every|exactly|at least|at most|before|after|unless|except|given that|assuming|constraint|must|cannot)\b/gi

/** How much thought a message needs, and whether it's only small talk (which needs no tools). */
export function triage(m: Message): { level: Level; smallTalk: boolean } {
  const text = m.text.trim()
  const total = text.length + (m.fileChars ?? 0)
  if (m.tool === "think") return { level: "deep", smallTalk: false }
  if (text.length < 80 && !m.fileChars && !m.answering && SMALL_TALK.test(text.replace(/’/g, "'"))) return { level: "quick", smallTalk: true }
  // Rewording what's there takes little thought and nothing from outside.
  if ((m.tool === "translate" || m.tool === "improve") && total < 4_000) return { level: "quick", smallTalk: true }
  const count = (r: RegExp) => new Set(text.toLowerCase().match(r) ?? []).size
  let score = Math.min(4, count(HARD_WORDS) * 2)
  if (CAREFUL.test(text)) score += 3
  if (count(LINKED) >= 3) score += 2
  if ((text.match(/\d+(?:[.,]\d+)*/g)?.length ?? 0) >= 3) score += 1
  if (text.length > 500) score += 1
  if (text.length > 1_800) score += 1
  if (/```|\b(error|exception|traceback|stack trace)\b/i.test(text)) score += 1
  if ((text.match(/\?/g)?.length ?? 0) >= 3 || /(^|\n)\s*(\d+[.)]|[-*•])\s+\S[\s\S]*\n\s*(\d+[.)]|[-*•])\s+\S/.test(text)) score += 1
  if ((m.fileChars ?? 0) > 4_000) score += 1
  if (m.repo || m.tool === "repo" || m.tool === "code") score += 1
  return { level: score >= 3 ? "deep" : "normal", smallTalk: false }
}

/** Asking outright for a search. */
const LOOK = /\b(search|google|look (it |this |that |them )?up|find (out )?online|on the (web|internet)|browse)\b/i
/** Things that change, so what a model remembers may be wrong by now. */
const CURRENT =
  /\b(latest|newest|most recent|breaking|up[- ]to[- ]date|upcoming)\b|\bnews\b|\b(who|what|which)('s| is| are)? the (current|new)\b|\b(happen(ed|ing)|announced|released|score|won|playing|open|down|going on)\b.*\b(today|tonight|yesterday|this (week|month|year)|right now|recently)\b|\bhow much (does|do|is|are) .*\b(cost|worth|going for)\b|\b(current )?price of\b|\brelease date\b|\b(who|what|when|which|did|has|is|are|was|were)\b.*\b202[6-9]\b/i
/** Software whose details move on: its APIs, versions and docs. */
const SOFTWARE =
  /\b(use|using|integrat\w+|connect(ing)?( to)?|call(ing)?|with|through|via|from) (the |a |an )?[\w.@/-]+( [\w.@/-]+)? (api|sdk)\b|\b(api|sdk) (docs|documentation|reference)\b|\b(npm|pnpm|yarn|pip) (install|add)\b|\b(what|which|latest|current) version\b|\bversion of\b|\b(deprecated|breaking changes?|changelog)\b|\b(migrat\w+|upgrad\w+) (to|from)\b/i
/** Ones with tools of their own, or that need nothing from outside. */
const ELSEWHERE = /\b(weather|forecast|temperature|exchange rate|convert|in (usd|gbp|eur|aud|dollars|pounds|euros)|days? (until|till|between|since)|what('s| is) (the )?(date|time|day))\b/i

/** Whether an answer from memory could well be out of date, so it has to be looked up first. */
export const mustSearch = (text: string) => LOOK.test(text) || (!ELSEWHERE.test(text) && (CURRENT.test(text) || SOFTWARE.test(text)))

/** Whether a message is about writing or running software. */
export const aboutCode = (text: string) =>
  /\b(make|build|create|write|design|code|generate|fix|test|run|give me)\b.*\b(page|calculator|converter|generator|form|dashboard|quiz|timer|stopwatch|counter|tracker|widget|animation|prototype|to-?do|tool|bot|scraper|template)\b/i.test(text) ||
  /```|\b(code|coding|program(ming)?|script|function|class|api|sdk|library|framework|package|npm|pip|javascript|typescript|python|java|rust|golang|php|ruby|swift|kotlin|sql|css|html|react|vue|svelte|angular|node(\.?js)?|django|flask|website|web ?(app|page|site)|app|game|bug|debug|compile|deploy|algorithm|regex|json|csv|excel|spreadsheet|chart|plot|graph|dataset|simulat\w+)\b/i.test(text)

/** Whether they want something sent by email. */
export const aboutEmail = (text: string) => /\be-?mails?\b|\b(gmail|outlook|inbox)\b|\b(write|reply|send|message|draft)\b.*\S@\S+\.\w|\bsend (it|this|that|them|him|her|my \w+|a (note|message|reminder)) (to|a|an|over)\b/i.test(text)

export interface Needs {
  /** Must be able to use tools. */
  tools?: boolean
  /** Must be able to see pictures. */
  vision?: boolean
  /** Tokens the conversation takes up. */
  tokens?: number
}

const QUICK_NAMES = /lightning|flash|lite|haiku|mini|nano|luna|turbo|instant|small|fast/i
/** Models too small to answer well, or made for something other than talking to people. */
const NOT_FOR_AUTO = /toolcall|\b[0-7](\.\d+)?b\b|:(tee|extended|thinking|online|nitro|floor|exacto)$/i
/** A guess for a model nobody has scored: below the ones known to be good. */
const UNSCORED = 12
const score = (m: ModelInfo) => m.score ?? UNSCORED
const vendor = (id: string) => id.replace(/^~/, "").split("/")[0]

/** The most a model may charge, in dollars per million tokens written, for each level of "Auto (best)". */
/** How often a free model has to have worked lately, out of 100, for Auto to start with it. */
const MIN_UP = 80

const CEILING: Record<Level, number> = { quick: 1, normal: 12, deep: 30 }

export const isAuto = (id: string) => id === AUTO_MODEL || id === BEST_MODEL

/**
 * The models for a message, first choice first, when the user leaves it to the app: free ones
 * for Auto (free), or any for Auto (best). The next one is from another maker, so one company
 * having a bad day doesn't stop the reply. Free always ends with OpenRouter's own free router.
 */
export function pickModels(auto: string, level: Level, needs: Needs, list: ModelInfo[], now = Date.now()): string[] {
  const free = auto !== BEST_MODEL
  const suited = list.filter(
    (m) =>
      !isAuto(m.id) &&
      !m.id.startsWith("~") &&
      !NOT_FOR_AUTO.test(m.id) &&
      // Paying for the best means not waiting in the queues that free models have.
      (free ? !m.paid : !!m.paid) &&
      (!needs.tools || m.tools !== false) &&
      (!needs.vision || m.vision === true) &&
      (!m.context || m.context >= (needs.tokens ?? 0) * 1.4) &&
      (!m.expires || Date.parse(m.expires) > now),
  )
  // Starting with one that mostly fails means a wait before the next is tried.
  const working = suited.filter((m) => (m.up ?? 100) >= MIN_UP)
  const able = working.length ? working : suited
  const quick = (m: ModelInfo) => Number(QUICK_NAMES.test(m.id))
  let ranked: ModelInfo[]
  if (free) ranked = [...able].sort((a, b) => (level === "quick" ? quick(b) - quick(a) || Number(!!a.mustReason) - Number(!!b.mustReason) : 0) || score(b) - score(a) || (b.context ?? 0) - (a.context ?? 0))
  else {
    const within = able.filter((m) => (m.price ?? 0) <= CEILING[level] && m.score !== undefined)
    ranked = [...(within.length ? within : able)].sort((a, b) => score(b) - score(a) || (a.price ?? 0) - (b.price ?? 0))
  }
  const first = ranked[0]
  if (!first) return [AUTO_MODEL]
  const next = ranked.find((m) => vendor(m.id) !== vendor(first.id)) ?? ranked[1]
  return [first.id, ...(next ? [next.id] : []), ...(free ? [AUTO_MODEL] : [])]
}

const WANTED: Record<Level, Effort[]> = {
  quick: ["none", "minimal", "low", "medium"],
  normal: ["medium", "low", "high"],
  deep: ["high", "xhigh", "max", "medium"],
}

/** The thinking level to ask a model for: the nearest it has to what the message needs. */
export function effortFor(level: Level, id: string, list: ModelInfo[]): Effort | undefined {
  const m = list.find((x) => x.id === id)
  // Not in the list (it hasn't loaded, or it's a router): only say so when it matters.
  if (!m || isAuto(id)) return level === "deep" ? "high" : undefined
  if (!m.reasons) return undefined
  // One that always thinks turns down being told not to.
  return WANTED[level].find((e) => (e !== "none" || !m.mustReason) && (!m.efforts?.length || m.efforts.includes(e)))
}
