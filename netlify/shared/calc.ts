// A calculator for the assistant: works out an expression exactly as written, without running
// any code. Models guess at long sums; this doesn't. Pure, unit tested.

type Token = { t: "num"; v: number } | { t: "op"; v: string } | { t: "name"; v: string } | { t: "text"; v: string }

/** Rounds halves away from zero, going by the number as written, so 2.675 to 2 places is 2.68. */
function round(n: number, places = 0) {
  const shift = (x: number, by: number) => {
    const [digits, power = "0"] = String(x).split("e")
    return Number(`${digits}e${Number(power) + by}`)
  }
  return Math.sign(n) * shift(Math.round(shift(Math.abs(n), places)), -places)
}

const FUNCTIONS: Record<string, (...n: number[]) => number> = {
  sqrt: Math.sqrt,
  cbrt: Math.cbrt,
  abs: Math.abs,
  round,
  floor: Math.floor,
  ceil: Math.ceil,
  min: Math.min,
  max: Math.max,
  sum: (...n) => n.reduce((a, b) => a + b, 0),
  mean: (...n) => n.reduce((a, b) => a + b, 0) / n.length,
  exp: Math.exp,
  ln: Math.log,
  log: (n, base = 10) => (base === 10 ? Math.log10(n) : Math.log(n) / Math.log(base)),
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  mod: (a, b) => a - b * Math.floor(a / b),
}
const CONSTANTS: Record<string, number> = { pi: Math.PI, e: Math.E }

function tokens(text: string): Token[] {
  const out: Token[] = []
  const s = text
    .replace(/[£$€¥]/g, "")
    .replace(/[×✕]/g, "*")
    .replace(/(?<=[\d)%])\s*x\s*(?=[\d(.])/gi, "*")
    .replace(/÷/g, "/")
    .replace(/[−–]/g, "-")
    .replace(/\*\*/g, "^")
  const number = /(\d+\.?\d*(?:e[+-]?\d+)?|\.\d+)/iy
  const grouped = /\d{1,3}(?:,\d{3})+(?!\d)(?:\.\d+)?/y
  const rest = /([a-z]+)|"([^"]*)"|'([^']*)'|([-+*/^%(),])/iy
  /** For each open bracket, whether it's a function's. */
  const brackets: boolean[] = []
  for (let at = 0; ; ) {
    while (/\s/.test(s[at] ?? "")) at++
    if (at >= s.length) return out
    for (const r of [grouped, number, rest]) r.lastIndex = at
    const long = grouped.exec(s)
    // In a list, "1,250" could be one number or two. Better to ask than to work out the wrong sum.
    if (long && brackets.includes(true)) throw new Error(`inside a function, write ${long[0].replace(/,/g, "")} without commas, and put a space after each comma in a list`)
    const m = long ?? number.exec(s) ?? rest.exec(s)
    if (!m) throw new Error(`can't read "${s.slice(at, at + 20).trim()}"`)
    at += m[0].length
    if (/^[\d.]/.test(m[0])) out.push({ t: "num", v: Number(m[0].replace(/,/g, "")) })
    else if (m[1]) out.push({ t: "name", v: m[1].toLowerCase() })
    else if (m[4]) {
      const before = out.at(-1)
      if (m[4] === "(") brackets.push(before?.t === "name" && before.v !== "of")
      if (m[4] === ")") brackets.pop()
      out.push({ t: "op", v: m[4] })
    } else out.push({ t: "text", v: m[2] ?? m[3] ?? "" })
  }
}

/** Days from one date to another ("2026-12-23"), counting calendar days. */
function days(from: string, to: string) {
  const at = (d: string) => {
    const m = d.trim().match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/)
    const time = m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : NaN
    if (!m || new Date(time).getUTCDate() !== +m[3]) throw new Error(`"${d}" isn't a date like 2026-12-23`)
    return time
  }
  return (at(to) - at(from)) / 86_400_000
}

/** The value of an expression. Throws, saying what's wrong with it, when it can't be worked out. */
export function calculate(text: string): number {
  if (text.length > 1_000) throw new Error("that's too long")
  const list = tokens(text)
  let i = 0
  let depth = 0
  const peek = (v: string) => list[i]?.t === "op" && list[i].v === v
  const eat = (v: string) => peek(v) && ++i > 0
  const want = (v: string) => {
    if (!eat(v)) throw new Error(`expected "${v}"${list[i] ? ` before "${list[i].v}"` : " at the end"}`)
  }

  const sum = (): number => {
    let n = product()
    for (;;) {
      if (eat("+")) n += term(n)
      else if (eat("-")) n -= term(n)
      else return n
    }
  }
  /** After + or -, "10%" means ten percent of what's before it, as on a calculator. */
  const term = (base: number) => {
    const start = i
    const n = product()
    const alone = list[start]?.t === "num" && i === start + 2 && list[start + 1].t === "op" && list[start + 1].v === "%"
    return alone ? base * n : n
  }
  const product = (): number => {
    let n = unary()
    for (;;) {
      if (eat("*")) n *= unary()
      else if (eat("/")) {
        const by = unary()
        if (by === 0) throw new Error("that divides by zero")
        n /= by
      } else if (list[i]?.t === "name" && list[i].v === "of") {
        i++
        n *= unary()
      } else if (peek("(") || list[i]?.t === "name") n *= unary()
      else return n
    }
  }
  const unary = (): number => (eat("-") ? -unary() : eat("+") ? unary() : power())
  const power = (): number => {
    const n = percent()
    return eat("^") ? n ** unary() : n
  }
  const percent = (): number => {
    let n = value()
    while (eat("%")) n /= 100
    return n
  }
  const value = (): number => {
    if (++depth > 200) throw new Error("that's nested too deeply")
    try {
      const token = list[i++]
      if (!token) throw new Error("it stops partway")
      if (token.t === "num") return token.v
      if (token.t === "op" && token.v === "(") {
        const n = sum()
        want(")")
        return n
      }
      if (token.t === "name") {
        if (token.v === "days" && eat("(")) {
          const [from, comma, to] = [list[i++], list[i++], list[i++]]
          if (from?.t !== "text" || comma?.v !== "," || to?.t !== "text") throw new Error('write days("2026-01-31", "2026-03-01")')
          want(")")
          return days(from.v, to.v)
        }
        if (Object.hasOwn(CONSTANTS, token.v)) return CONSTANTS[token.v]
        if (Object.hasOwn(FUNCTIONS, token.v)) {
          want("(")
          const args = [sum()]
          while (eat(",")) args.push(sum())
          want(")")
          return FUNCTIONS[token.v](...args)
        }
      }
      throw new Error(`"${token.v}" doesn't belong there`)
    } finally {
      depth--
    }
  }

  const n = sum()
  if (i < list.length) throw new Error(`"${list[i].v}" doesn't belong there`)
  if (!Number.isFinite(n)) throw new Error("there's no finite answer")
  return n
}

/** A result as people write it: without the tail that floating point leaves, and with separators. */
export function showNumber(n: number) {
  const text = String(Number(n.toPrecision(15)))
  if (text.includes("e")) return text
  const [whole, part] = text.split(".")
  return whole.replace(/\B(?=(\d{3})+$)/g, ",") + (part ? `.${part}` : "")
}
