// Line diff (Myers' algorithm) and unified-diff formatting for `git diff` and the change view.

export type DiffOp = { type: "same" | "add" | "del"; line: string }

function split(text: string) {
  if (text === "") return []
  const lines = text.split("\n")
  if (lines[lines.length - 1] === "") lines.pop()
  return lines
}

/** Beyond this many differing lines the exact shortest diff costs too much memory to be worth finding. */
const MAX_EDITS = 1500

export function diffLines(before: string, after: string): DiffOp[] {
  const a = split(before)
  const b = split(after)
  // Most edits leave the start and end of a file alone, so only the middle is compared.
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let end = 0
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++
  const same = (line: string): DiffOp => ({ type: "same", line })
  return [...a.slice(0, start).map(same), ...middle(a.slice(start, a.length - end), b.slice(start, b.length - end)), ...a.slice(a.length - end).map(same)]
}

function middle(a: string[], b: string[]): DiffOp[] {
  const replaced = (): DiffOp[] => [...a.map((line) => ({ type: "del" as const, line })), ...b.map((line) => ({ type: "add" as const, line }))]
  if (!a.length || !b.length) return replaced()
  const n = a.length
  const m = b.length
  const max = n + m
  const v: Record<number, number> = { 1: 0 }
  const trace: Record<number, number>[] = []
  outer: for (let d = 0; d <= max; d++) {
    if (d > MAX_EDITS) return replaced()
    trace.push({ ...v })
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[k - 1] < v[k + 1]) ? v[k + 1] : v[k - 1] + 1
      let y = x - k
      while (x < n && y < m && a[x] === b[y]) {
        x++
        y++
      }
      v[k] = x
      if (x >= n && y >= m) break outer
    }
  }
  // Walk back through the trace to recover the edit script.
  const ops: DiffOp[] = []
  let x = n
  let y = m
  for (let d = trace.length - 1; d >= 0; d--) {
    const vd = trace[d]
    const k = x - y
    const prevK = k === -d || (k !== d && vd[k - 1] < vd[k + 1]) ? k + 1 : k - 1
    const prevX = vd[prevK] ?? 0
    const prevY = prevX - prevK
    while (x > prevX && y > prevY) {
      ops.push({ type: "same", line: a[x - 1] })
      x--
      y--
    }
    if (d > 0) {
      if (x === prevX) ops.push({ type: "add", line: b[y - 1] })
      else ops.push({ type: "del", line: a[x - 1] })
    }
    x = prevX
    y = prevY
  }
  return ops.reverse()
}

export function diffStats(before: string | undefined, after: string | undefined) {
  const ops = diffLines(before ?? "", after ?? "")
  return { added: ops.filter((o) => o.type === "add").length, removed: ops.filter((o) => o.type === "del").length }
}

/** A unified diff with 3 lines of context, like `git diff`. */
export function unifiedDiff(path: string, before: string | undefined, after: string | undefined, context = 3) {
  const ops = diffLines(before ?? "", after ?? "")
  if (!ops.some((o) => o.type !== "same")) return ""
  const header = [
    `diff --git a/${path} b/${path}`,
    before === undefined ? "new file" : after === undefined ? "deleted file" : "",
    `--- ${before === undefined ? "/dev/null" : `a/${path}`}`,
    `+++ ${after === undefined ? "/dev/null" : `b/${path}`}`,
  ].filter(Boolean)
  const out: string[] = [...header]
  let i = 0
  let oldLine = 1
  let newLine = 1
  while (i < ops.length) {
    if (ops[i].type === "same") {
      i++
      oldLine++
      newLine++
      continue
    }
    // Start a hunk with up to `context` lines before the change.
    const start = Math.max(0, i - context)
    let oldStart = oldLine - (i - start)
    let newStart = newLine - (i - start)
    let end = i
    let lastChange = i
    while (end < ops.length && end - lastChange <= context * 2) {
      if (ops[end].type !== "same") lastChange = end
      end++
    }
    end = Math.min(ops.length, lastChange + context + 1)
    const hunk = ops.slice(start, end)
    const oldCount = hunk.filter((o) => o.type !== "add").length
    const newCount = hunk.filter((o) => o.type !== "del").length
    out.push(`@@ -${oldCount ? oldStart : oldStart - 1},${oldCount} +${newCount ? newStart : newStart - 1},${newCount} @@`)
    for (const o of hunk) out.push((o.type === "add" ? "+" : o.type === "del" ? "-" : " ") + o.line)
    for (let j = i; j < end; j++) {
      if (ops[j].type !== "add") oldLine++
      if (ops[j].type !== "del") newLine++
    }
    i = end
  }
  return out.join("\n")
}

export interface DiffRow {
  type: DiffOp["type"] | "gap"
  text: string
  /** Line numbers before and after. */
  a?: number
  b?: number
}

/** A diff as rows to show: changed lines with a little around them, and gaps saying how much was skipped. */
export function diffRows(before: string | undefined, after: string | undefined, context = 3): DiffRow[] {
  const ops = diffLines(before ?? "", after ?? "")
  const near = new Uint8Array(ops.length)
  ops.forEach((o, i) => o.type !== "same" && near.fill(1, Math.max(0, i - context), i + context + 1))
  const rows: DiffRow[] = []
  let a = 0
  let b = 0
  let skipped = 0
  const gap = () => {
    if (skipped) rows.push({ type: "gap", text: `${skipped} unchanged line${skipped === 1 ? "" : "s"}` })
    skipped = 0
  }
  ops.forEach((o, i) => {
    if (o.type !== "add") a++
    if (o.type !== "del") b++
    if (!near[i]) return void skipped++
    gap()
    rows.push({ type: o.type, text: o.line, ...(o.type !== "add" ? { a } : {}), ...(o.type !== "del" ? { b } : {}) })
  })
  gap()
  return rows
}
