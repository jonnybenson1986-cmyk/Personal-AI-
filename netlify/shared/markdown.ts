// Turns a web page into Markdown for the AI: headings, lists, tables, links and, above all, code
// with its spacing intact. Goes through the page once and never looks back over what it has
// written, so a page can't be made to take long. Unit tested.

const ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", mdash: "—", ndash: "–", hellip: "…", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“",
  copy: "©", reg: "®", trade: "™", times: "×", divide: "÷", deg: "°", plusmn: "±", frac12: "½", frac14: "¼", frac34: "¾", pound: "£", euro: "€", yen: "¥", cent: "¢",
  middot: "·", bull: "•", laquo: "«", raquo: "»", larr: "←", rarr: "→", uarr: "↑", darr: "↓", eacute: "é", egrave: "è", agrave: "à", ccedil: "ç", uuml: "ü", ouml: "ö", auml: "ä", szlig: "ß", ntilde: "ñ",
}

const point = (n: number) => (n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : "")

export function decode(text: string) {
  if (!text.includes("&")) return text
  return text
    .replace(/&#(\d{1,7});/g, (_, n) => point(Number(n)))
    .replace(/&#x([\da-f]{1,6});/gi, (_, n) => point(parseInt(n, 16)))
    .replace(/&([a-z]{2,8}\d{0,2});/gi, (m, name) => ENTITIES[name] ?? ENTITIES[name.toLowerCase()] ?? m)
}

/** Left out with everything inside them: not what the page says. */
const SKIPPED = new Set(["script", "style", "noscript", "svg", "template", "iframe", "nav", "footer", "header", "form", "aside", "button", "select", "dialog", "canvas", "video", "audio", "object"])
const BLOCKS = new Set(["p", "div", "section", "article", "main", "figure", "figcaption", "dl", "dt", "dd", "address", "details", "summary", "table", "hr", "center", "fieldset", "legend"])
const MARKS: Record<string, string> = { strong: "**", b: "**", code: "`", kbd: "`", samp: "`" }

interface Tag {
  name: string
  closing: boolean
  attributes: string
  /** Where the page goes on after it. */
  end: number
}

/** The tag starting at a "<", or undefined when it's only a less-than sign. */
function readTag(html: string, at: number): Tag | undefined {
  let i = at + 1
  const closing = html[i] === "/"
  if (closing) i++
  const from = i
  while (i < html.length && i - from < 40 && /[a-zA-Z0-9-]/.test(html[i])) i++
  if (i === from || !/[a-zA-Z]/.test(html[from])) return undefined
  const tag = (end: number): Tag => ({ name: html.slice(from, Math.min(i, end)).toLowerCase(), closing, attributes: html.slice(i, end), end: end + 1 })
  // Up to its ">", which doesn't count inside quotes.
  for (let k = i, quote = ""; k < html.length; k++) {
    const c = html[k]
    if (quote) {
      if (c === quote) quote = ""
    } else if ((c === '"' || c === "'") && html[k - 1] === "=") quote = c
    else if (c === ">") return tag(k)
  }
  // A quote that's never closed: the first ">" will have to do.
  const end = html.indexOf(">", i)
  return end < 0 ? undefined : tag(end)
}

const PATTERNS = Object.fromEntries(["href", "class"].map((name) => [name, new RegExp(`(?:^|\\s)${name}\\s{0,3}=\\s{0,3}(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, "i")]))
function attribute(attributes: string, name: "href" | "class") {
  if (attributes.length < 5) return undefined
  const m = attributes.slice(0, 4_000).match(PATTERNS[name])
  return m ? decode(m[1] ?? m[2] ?? m[3] ?? "").trim() : undefined
}

/** The language a code block names in its class, as documentation sites do: "language-ts", "highlight-source-python". */
const languageOf = (attributes: string) => attribute(attributes, "class")?.match(/(?:^|\s)(?:language|lang|highlight-source|brush:?)-?\s?([a-z0-9+#]{1,20})\b/i)?.[1]?.toLowerCase()

/** Text being put together, knowing only how it ends. */
class Writer {
  private parts: string[] = []
  size = 0
  /** Line breaks it ends with. */
  breaks = 0
  last = ""

  add(s: string) {
    if (!s) return
    this.parts.push(s)
    this.size += s.length
    let n = 0
    while (n < s.length && s[s.length - 1 - n] === "\n") n++
    this.breaks = n === s.length ? this.breaks + n : n
    this.last = s[s.length - 1]
  }

  /** Adds words, with one space where there was any. */
  words(s: string) {
    this.add(s[0] === " " && (!this.size || this.last === " " || this.last === "\n") ? s.slice(1) : s)
  }

  /** Ends the line, leaving `n` line breaks. */
  end(n: number) {
    if (!this.size) return
    if (this.last === " ") {
      const tail = this.parts.pop()!.slice(0, -1)
      this.size -= 1
      this.breaks = 0
      if (tail) this.parts.push(tail)
      this.last = tail.at(-1) ?? this.parts.at(-1)?.at(-1) ?? ""
    }
    if (this.breaks < n) this.add("\n".repeat(n - this.breaks))
  }

  toString() {
    return this.parts.join("")
  }
}

/** Something open that's written once it closes: a link, bold or code words, a table cell. */
interface Frame {
  kind: "page" | "link" | "mark" | "cell"
  w: Writer
  mark?: string
  href?: string
}

const DEEPEST = 10

/** Reads HTML, giving Markdown of at most about `most` characters. `base` makes links whole; without `links`, only their words are kept. */
export function toMarkdown(html: string, base?: URL, { most = 80_000, links = true } = {}): string {
  const low = html.toLowerCase()
  const frames: Frame[] = [{ kind: "page", w: new Writer() }]
  const top = () => frames[frames.length - 1]
  /** Inside a <pre>: text is kept exactly as it is. */
  let pre: { text: string[]; language?: string; ends: string } | undefined
  const lists: { ordered: boolean; n: number }[] = []
  let row: string[] | undefined
  let rows = 0
  /** Just after "- " or "> ": what comes next belongs on the same line. */
  let started = false

  const settle = (f: Frame) => {
    const s = f.w.toString()
    const inner = s.trim()
    const into = top().w
    if (f.kind === "cell") return void row?.push(inner.replace(/\s+/g, " ").replace(/\|/g, "\\|"))
    if (!inner) return void (s && into.words(" "))
    const around = (t: string) => into.words(`${/^\s/.test(s) ? " " : ""}${t}${/\s$/.test(s) ? " " : ""}`)
    if (f.kind === "mark") return inner.includes("\n") ? into.add(s) : around(`${f.mark}${inner}${f.mark}`)
    // A card or heading that's all one link: the heading goes outside it.
    const [, level = "", words] = inner.match(/^(#{1,6} )?([\s\S]*)$/)!
    const label = words.replace(/\s*\n+(#{1,6} )?\s*/g, " — ")
    const whole = `[${label.length > 200 ? `${label.slice(0, 199)}…` : label}](${f.href})`
    if (level && into === frames[0].w) {
      into.end(2)
      into.add(`${level}${whole}`)
      into.end(2)
    } else around(whole)
  }
  const open = (f: Omit<Frame, "w">) => {
    if (frames.length < DEEPEST) frames.push({ ...f, w: new Writer() })
  }
  /** Closes the nearest open thing of a kind, and whatever was left open inside it. */
  const close = (match: (f: Frame) => boolean) => {
    let at = frames.length - 1
    while (at > 0 && !match(frames[at])) at--
    while (at > 0 && frames.length > at) settle(frames.pop()!)
  }
  const line = (n: number) => {
    // Bold and code words don't run on past the end of a paragraph.
    while (top().kind === "mark") settle(frames.pop()!)
    if (top().kind === "cell") top().w.words(" ")
    else if (started) started = false
    else top().w.end(n)
  }
  const text = (raw: string) => {
    if (pre) {
      const t = decode(raw)
      if (t) pre.text.push(t), (pre.ends = t[t.length - 1])
      return
    }
    const t = decode(raw).replace(/\s+/g, " ")
    if (!t || (t === " " && started)) return
    top().w.words(started ? t.trimStart() : t)
    started = false
  }

  for (let i = 0; i < html.length && frames[0].w.size < most; ) {
    const next = html.indexOf("<", i)
    if (next < 0) {
      text(html.slice(i))
      break
    }
    if (next > i) text(html.slice(i, next))
    const after = html[next + 1]
    if (after === "!" || after === "?") {
      const end = low.startsWith("<!--", next) ? html.indexOf("-->", next + 4) + 2 : html.indexOf(">", next)
      if (end < 2) break
      i = end + 1
      continue
    }
    const tag = readTag(html, next)
    if (!tag) {
      // No tags are left when there's no ">" ahead.
      if (html.indexOf(">", next) < 0) {
        text(html.slice(next))
        break
      }
      text("<")
      i = next + 1
      continue
    }
    i = tag.end
    const { name, closing } = tag

    if (SKIPPED.has(name)) {
      if (!closing && !tag.attributes.trimEnd().endsWith("/")) {
        const end = low.indexOf(`</${name}`, i)
        if (end < 0) break
        const gt = html.indexOf(">", end)
        i = gt < 0 ? html.length : gt + 1
        if (!pre && name !== "svg" && name !== "button") line(1)
      }
      continue
    }

    if (pre) {
      if (name === "pre" && closing) {
        const body = pre.text.join("").replace(/^\n/, "").trimEnd()
        const fence = body.includes("```") ? "~~~~" : "```"
        if (body) top().w.add(`${fence}${pre.language ?? ""}\n${body}\n${fence}`)
        pre = undefined
        line(2)
      } else if (name === "br") pre.text.push((pre.ends = "\n"))
      else if (name === "code" && !closing) pre.language ??= languageOf(tag.attributes)
      // Some sites put each line of code in a block of its own.
      else if (closing && (name === "div" || name === "p" || name === "li") && pre.ends !== "\n") pre.text.push((pre.ends = "\n"))
      continue
    }

    const mark = MARKS[name]
    if (mark) {
      if (closing) close((f) => f.kind === "mark" && f.mark === mark)
      else open({ kind: "mark", mark })
    } else if (/^h[1-6]$/.test(name)) {
      line(2)
      if (!closing && top().kind !== "cell") {
        top().w.add(`${"#".repeat(Number(name[1]))} `)
        started = true
      }
    } else if (name === "pre") {
      if (!closing) {
        line(2)
        pre = { text: [], language: languageOf(tag.attributes), ends: "" }
      }
    } else if (name === "br") {
      if (top().kind === "page") top().w.end(Math.min(2, top().w.breaks + 1))
      else top().w.words(" ")
    } else if (name === "a") {
      close((f) => f.kind === "link")
      const href = closing || !links ? undefined : attribute(tag.attributes, "href")
      if (href && !/^(#|javascript:|mailto:|tel:|data:)/i.test(href)) {
        try {
          const url = new URL(href, base)
          if (/^https?:$/.test(url.protocol)) open({ kind: "link", href: url.href.replace(/[()]/g, (c) => (c === "(" ? "%28" : "%29")) })
        } catch {
          // Not an address: just its words.
        }
      }
    } else if (name === "ul" || name === "ol") {
      line(lists.length ? 1 : 2)
      if (closing) lists.pop()
      else if (lists.length < DEEPEST) lists.push({ ordered: name === "ol", n: 0 })
      if (closing && !lists.length) line(2)
    } else if (name === "li") {
      line(1)
      const list = lists[lists.length - 1]
      if (!closing && top().kind !== "cell") {
        top().w.add(`${"  ".repeat(Math.max(0, lists.length - 1))}${list?.ordered ? `${++list.n}.` : "-"} `)
        started = true
      }
    } else if (name === "tr") {
      close((f) => f.kind === "cell")
      if (row?.some(Boolean)) {
        line(rows ? 1 : 2)
        top().w.add(`| ${row.join(" | ")} |`)
        if (!rows++) top().w.add(`\n|${" --- |".repeat(row.length)}`)
      }
      row = closing ? undefined : []
    } else if (name === "td" || name === "th") {
      close((f) => f.kind === "cell")
      if (!closing && row && row.length < 40) open({ kind: "cell" })
    } else if (name === "blockquote") {
      line(2)
      if (!closing && top().kind === "page") {
        top().w.add("> ")
        started = true
      }
    } else if (BLOCKS.has(name)) {
      if (name === "table") rows = 0
      line(name === "div" || name === "dt" || name === "dd" || lists.length ? 1 : 2)
    }
  }
  if (pre) top().w.add(`\`\`\`${pre.language ?? ""}\n${pre.text.join("").trim()}\n\`\`\``)
  while (frames.length > 1) settle(frames.pop()!)
  return frames[0].w.toString().trim()
}
