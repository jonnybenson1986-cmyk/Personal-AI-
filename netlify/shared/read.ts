// Fetches a web page for the AI to read and boils it down to Markdown.
import { decode, toMarkdown } from "./markdown.ts"

const MAX_BYTES = 3_000_000
const MAX_CHARS = 60_000
export const MAX_REDIRECTS = 3
const TIMEOUT_MS = 15_000

/** A failure with the HTTP status to answer with. */
export class ReaderError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

/** Only public http(s) sites: no local, private-network or bare-IP addresses. */
export function allowedUrl(input: string | null): URL | undefined {
  if (!input) return undefined
  let url: URL
  try {
    url = new URL(/^https?:\/\//i.test(input) ? input : `https://${input}`)
  } catch {
    return undefined
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return undefined
  if (url.username || url.password) return undefined
  const host = url.hostname.toLowerCase().replace(/\.$/, "")
  if (!host.includes(".") || host.startsWith("[")) return undefined
  // Public pages are on the standard ports; others are usually something internal.
  if (url.port) return undefined
  if (/^(localhost|.*\.(localhost|local|internal|lan|home|corp))$/.test(host)) return undefined
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) return undefined
  return url
}

/** The part of a page that's about its subject. */
const mainPart = (html: string) => html.match(/<(article|main)[\s>][\s\S]*<\/\1>/i)?.[0] ?? html.match(/<body[\s\S]*<\/body>/i)?.[0] ?? html

/** A page's title and what it says, as Markdown: without menus, scripts and styling, and with code kept as written. */
export function pageToMarkdown(html: string, base?: URL) {
  const title = decode(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "").replace(/\s+/g, " ").trim()
  const part = mainPart(html)
  let text = toMarkdown(part, base)
  // An encyclopedia links every other word, which leaves less room for what it says. (The best are listed separately.)
  if ((text.match(/\]\(http/g)?.length ?? 0) > MOST_INLINE_LINKS) text = toMarkdown(part, base, { links: false })
  // Some pages put almost nothing in <main>, or everything in a part that's normally a menu.
  if (text.length < 200 && part !== html) {
    const whole = toMarkdown(html.match(/<body[\s\S]*<\/body>/i)?.[0] ?? html, base)
    if (whole.length > text.length * 2) text = whole
  }
  return { title, text: text.length > MAX_CHARS ? `${text.slice(0, MAX_CHARS)}\n\n[Page cut short]` : text }
}

const MAX_LINKS = 40
const MOST_INLINE_LINKS = 80

/**
 * Where a page's links go, as full addresses, with those in the main part first. The AI may only
 * open addresses it has seen, so this is how it gets from page to page.
 */
export function pageLinks(html: string, base: URL) {
  const links = new Map<string, string>()
  for (const part of [mainPart(html), html])
    // (Every repeat has a limit, so a page can't be written to make this slow.)
    for (const m of part.matchAll(/<a\b[^<>]{0,500}?\bhref\s{0,5}=\s{0,5}(?:"([^"<>]{1,1000})"|'([^'<>]{1,1000})'|([^\s"'<>]{1,1000}))[^<>]{0,1000}>([\s\S]{1,500}?)<\/a>/gi)) {
      if (links.size >= MAX_LINKS) break
      const text = decode(m[4].replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim().slice(0, 80)
      let url: URL | undefined
      try {
        url = allowedUrl(new URL(decode(m[1] ?? m[2] ?? m[3]), base).href)
      } catch {
        continue
      }
      if (!text || !url) continue
      url.hash = ""
      if (url.href !== base.href && !links.has(url.href)) links.set(url.href, text)
    }
  return [...links].map(([url, text]) => ({ text, url }))
}

/**
 * Fetches a page, following redirects by hand: every address it moves to is checked by
 * allowedUrl like the first one, so a public page can't send the reader to a private address.
 * One deadline covers all the hops.
 */
export async function fetchPublic(start: URL, doFetch: typeof fetch = fetch): Promise<{ res: Response; url: URL }> {
  const signal = AbortSignal.timeout(TIMEOUT_MS)
  let url = start
  for (let hop = 0; ; hop++) {
    const res = await doFetch(url, {
      headers: { "user-agent": "Mozilla/5.0 (compatible; JonnysAI/1.0; +reader)", accept: "text/html,text/plain;q=0.9,*/*;q=0.5" },
      redirect: "manual",
      signal,
    })
    const location = res.headers.get("location")
    if (res.status >= 300 && res.status < 400 && location) {
      await res.body?.cancel().catch(() => {})
      if (hop >= MAX_REDIRECTS) throw new ReaderError(502, "That page redirected too many times.")
      const next = allowedUrl(new URL(location, url).href)
      if (!next) throw new ReaderError(400, "That page redirects somewhere the AI can't read.")
      url = next
      continue
    }
    return { res, url }
  }
}

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } })
}

/** GitHub often turns readers away from its pages, but the files behind them are open to all. */
export function githubFile(url: URL): URL | undefined {
  if (url.hostname !== "github.com" && url.hostname !== "www.github.com") return undefined
  const [owner, repo, kind, ref, ...path] = url.pathname.split("/").filter(Boolean)
  if (!owner || !repo || /^(features|topics|orgs|settings|marketplace|sponsors|search)$/.test(owner)) return undefined
  if (!kind) return new URL(`https://raw.githubusercontent.com/${owner}/${repo.replace(/\.git$/, "")}/HEAD/README.md`)
  return kind === "blob" && ref && path.length ? new URL(`https://raw.githubusercontent.com/${owner}/${repo}/${ref}/${path.join("/")}`) : undefined
}

export async function readPage(req: Request) {
  // Only this app's own pages may use the reader (browsers send this header).
  const site = req.headers.get("sec-fetch-site")
  if (site && site !== "same-origin") return json(403, { error: { message: "Not allowed." } })
  const start = allowedUrl(new URL(req.url).searchParams.get("url"))
  if (!start) return json(400, { error: { message: "That doesn't look like a public web address." } })

  let res: Response
  let url: URL
  try {
    ;({ res, url } = await fetchPublic(start))
  } catch (e) {
    if (e instanceof ReaderError) return json(e.status, { error: { message: e.message } })
    return json(502, { error: { message: "Couldn't reach that site." } })
  }
  const file = res.ok ? undefined : githubFile(url)
  if (file) {
    await res.body?.cancel().catch(() => {})
    const raw = await fetchPublic(file).catch(() => undefined)
    if (raw?.res.ok) res = raw.res
  }
  if (!res.ok) return json(502, { error: { message: `The site returned ${res.status}.` } })
  const type = res.headers.get("content-type") ?? ""
  if (!/text\/html|text\/plain|application\/xhtml|text\/markdown|application\/json/.test(type)) return json(415, { error: { message: "That link isn't a web page the AI can read." } })

  // Read at most MAX_BYTES so a huge download can't stall the function.
  const reader = res.body!.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  while (size < MAX_BYTES) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
    size += value.length
  }
  await reader.cancel().catch(() => {})
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const c of chunks) {
    bytes.set(c, offset)
    offset += c.length
  }
  const raw = new TextDecoder().decode(bytes)
  if (!/html|xhtml/.test(type)) {
    if (!raw.trim()) return json(422, { error: { message: "That page has no readable text." } })
    return json(200, { url: url.href, title: "", text: raw.slice(0, MAX_CHARS) })
  }
  const page = { ...pageToMarkdown(raw, url), links: [] as ReturnType<typeof pageLinks> }
  // The text has its own links in it, so only the others (menus, mostly) are listed.
  page.links = pageLinks(raw, url).filter((l) => !page.text.includes(l.url))
  if (!page.text) return json(422, { error: { message: "That page has no readable text (it may need JavaScript)." } })
  return json(200, { url: url.href, ...page })
}
