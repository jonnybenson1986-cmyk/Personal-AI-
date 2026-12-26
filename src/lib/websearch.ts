// Searching from this device: through the site when it has a search key, or else in free public
// sources that need none. Those are asked from here rather than the server because they limit
// each address, and servers share theirs.
import { type Found, PERIODS, type SearchAsk, searchResult } from "../../netlify/shared/search.ts"
import type { ToolResult } from "../../netlify/shared/toolloop.ts"

type GetJson = <T>(url: string, signal: AbortSignal) => Promise<T>

const strip = (html: string) => {
  const doc = new DOMParser().parseFromString(html, "text/html")
  return (doc.body.textContent ?? "").replace(/\s+/g, " ").trim()
}
const day = (seconds: number) => new Date(seconds * 1000).toISOString().slice(0, 10)

const FILLER = new Set("a an the of in on for to and or with from by at is are was what whats which who how do does did can i my me your you it this that latest newest current version new best using use".split(" "))
/** The words of a search that say the most, in their order. */
export const telling = (query: string, most: number) => {
  const words = query.replace(/[“”"'?!,;:()]/g, " ").split(/\s+/).filter(Boolean)
  const kept = words.filter((w) => !FILLER.has(w.toLowerCase()))
  return (kept.length ? kept : words).slice(0, most).join(" ")
}

/** Questions Stack Overflow could help with. */
const TECHNICAL = /\b(api|sdk|code|function|error|exception|library|framework|package|npm|pip|javascript|typescript|python|java|rust|golang|php|ruby|sql|css|html|react|vue|svelte|angular|node|deno|bun|docker|kubernetes|git|linux|bash|regex|json|http|server|database|deploy\w*|netlify|vercel|aws|install\w*|compile\w*|debug\w*)\b/i

async function wikipedia(query: string, get: GetJson, signal: AbortSignal): Promise<Found[]> {
  const params = new URLSearchParams({ action: "query", format: "json", origin: "*", generator: "search", gsrsearch: query, gsrlimit: "3", prop: "extracts|info", exintro: "1", explaintext: "1", exlimit: "3", inprop: "url" })
  const { query: q } = await get<{ query?: { pages?: Record<string, { index: number; title: string; extract?: string; fullurl: string }> } }>(`https://en.wikipedia.org/w/api.php?${params}`, signal)
  return Object.values(q?.pages ?? {})
    .filter((p) => p.extract?.trim())
    .sort((a, b) => a.index - b.index)
    .map((p) => ({ title: `${p.title} (Wikipedia)`, url: p.fullurl, text: p.extract!.trim().slice(0, 900) }))
}

async function hackerNews(query: string, since: SearchAsk["since"], get: GetJson, signal: AbortSignal): Promise<Found[]> {
  // Its most popular stories are often years old, so it's always asked for recent ones.
  const days = { day: 1, week: 7, month: 31, year: 366 }[since ?? "year"]
  const params = new URLSearchParams({ query: telling(query, 5), tags: "story", hitsPerPage: "4", numericFilters: `created_at_i>${Math.floor(Date.now() / 1000) - days * 86_400}` })
  const { hits = [] } = await get<{ hits?: { title?: string; url?: string; objectID: string; created_at_i: number; points?: number; story_text?: string }[] }>(`https://hn.algolia.com/api/v1/search?${params}`, signal)
  return hits
    .filter((h) => h.title)
    .map((h) => ({ title: h.title!, url: h.url || `https://news.ycombinator.com/item?id=${h.objectID}`, date: day(h.created_at_i), text: h.story_text ? strip(h.story_text).slice(0, 500) : `Shared on Hacker News, ${h.points ?? 0} points.` }))
}

async function stackOverflow(query: string, get: GetJson, signal: AbortSignal): Promise<Found[]> {
  // It wants every word, so a long question finds nothing: fewer words are tried when that happens.
  for (const words of [4, 2]) {
    const found = await stackOverflowFor(telling(query, words), get, signal)
    if (found.length) return found
  }
  return []
}

async function stackOverflowFor(query: string, get: GetJson, signal: AbortSignal): Promise<Found[]> {
  const params = new URLSearchParams({ order: "desc", sort: "relevance", q: query, site: "stackoverflow", pagesize: "4" })
  const { items = [] } = await get<{ items?: { title: string; excerpt?: string; body?: string; question_id: number; answer_id?: number; last_activity_date?: number }[] }>(`https://api.stackexchange.com/2.3/search/excerpts?${params}`, signal)
  return items.map((i) => ({
    title: `${strip(i.title)} (Stack Overflow)`,
    url: i.answer_id ? `https://stackoverflow.com/a/${i.answer_id}` : `https://stackoverflow.com/questions/${i.question_id}`,
    text: strip(i.excerpt ?? i.body ?? "").slice(0, 900),
    ...(i.last_activity_date ? { date: day(i.last_activity_date) } : {}),
  }))
}

/** What free public sources have on something. One being down doesn't stop the others. */
async function publicSearch(ask: SearchAsk, get: GetJson, signal: AbortSignal): Promise<{ found: Found[]; from: string }> {
  const technical = TECHNICAL.test(ask.query)
  const parts: [string, Promise<Found[]>][] = [
    ...(technical ? [["Stack Overflow", stackOverflow(ask.query, get, signal)] as [string, Promise<Found[]>]] : []),
    ...(ask.news || ask.since ? [] : [["Wikipedia", wikipedia(ask.query, get, signal)] as [string, Promise<Found[]>]]),
    ["Hacker News", hackerNews(ask.query, ask.since, get, signal)],
  ]
  const done = await Promise.all(parts.map(async ([name, p]) => ({ name, found: await p.catch(() => (signal.throwIfAborted(), undefined)) })))
  const names = done.filter((d) => d.found).map((d) => d.name)
  if (!names.length) throw new Error("none of the sources could be reached")
  return { found: done.flatMap((d) => d.found ?? []), from: names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0] }
}

export interface SearchFrom {
  /** Whether the site has a search key. */
  site: boolean
  /** This device's pass, if it's the owner's. */
  sitePass?: string
  get: GetJson
  signal: AbortSignal
}

export async function searchFromHere(args: Record<string, unknown>, o: SearchFrom): Promise<ToolResult> {
  const query = String(args.query ?? "").replace(/\s+/g, " ").trim()
  if (!query) return { text: "Error: the search was empty." }
  const ask: SearchAsk = { query, news: args.news === true, since: PERIODS.find((p) => p === args.since) }
  if (o.site) {
    const params = new URLSearchParams({ q: query, ...(ask.news ? { news: "1" } : {}), ...(ask.since ? { since: ask.since } : {}) })
    const res = await fetch(`/api/search?${params}`, { signal: o.signal, headers: o.sitePass ? { "x-site-pass": o.sitePass } : {} }).catch(() => (o.signal.throwIfAborted(), undefined))
    const body = res?.ok ? ((await res.json().catch(() => undefined)) as { results?: Found[] } | undefined) : undefined
    if (body?.results) return searchResult(query, body.results)
    // Used up, or having trouble: what's free is better than nothing.
  }
  const { found, from } = await publicSearch(ask, o.get, o.signal)
  return searchResult(query, found, from)
}

/** The current version of a package, from the registry itself. */
export async function checkPackage(name: string, registry: string, get: GetJson, signal: AbortSignal): Promise<ToolResult> {
  const clean = name.trim().toLowerCase()
  if (!/^(@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*$/.test(clean)) return { text: "Error: that isn't a package name." }
  const did = `Checked the latest ${clean}`
  if (registry === "pypi") {
    const p = await get<{ info: { version: string; summary?: string; requires_python?: string; yanked?: boolean }; urls?: { upload_time_iso_8601?: string }[] }>(`https://pypi.org/pypi/${encodeURIComponent(clean)}/json`, signal)
    const url = `https://pypi.org/project/${clean}/`
    return {
      text: `${clean} on PyPI: the latest version is ${p.info.version}${p.urls?.[0]?.upload_time_iso_8601 ? `, released ${p.urls[0].upload_time_iso_8601.slice(0, 10)}` : ""}.${p.info.requires_python ? ` Needs Python ${p.info.requires_python}.` : ""}${p.info.yanked ? " It has been withdrawn by its authors." : ""}\n${p.info.summary ?? ""}\n${url}`,
      did,
      source: { title: `${clean} on PyPI`, url },
    }
  }
  const p = await get<{ version: string; description?: string; deprecated?: string; engines?: { node?: string }; license?: string }>(`https://registry.npmjs.org/${clean.replace("/", "%2f")}/latest`, signal)
  const url = `https://www.npmjs.com/package/${clean}`
  return {
    text: `${clean} on npm: the latest version is ${p.version}.${p.engines?.node ? ` Needs Node ${p.engines.node}.` : ""}${p.deprecated ? ` Its authors say not to use it any more: ${p.deprecated.slice(0, 300)}` : ""}\n${p.description ?? ""}\n${url}`,
    did,
    source: { title: `${clean} on npm`, url },
  }
}
