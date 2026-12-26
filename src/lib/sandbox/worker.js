// Runs code the AI wrote. This is a worker inside a frame with no origin, no storage and no
// network (netlify/shared/sandbox.ts), so all it can reach is what the app hands it: the files for this run,
// and Python's own files and packages, which it asks for by address and the app checks (run.ts).
// Sent to the frame as text, so it's plain JavaScript with nothing imported.

const realTimeout = self.setTimeout.bind(self)
const post = self.postMessage.bind(self)

const waiting = new Map()
let asked = 0
/** Asks the app for something at an address. It decides whether that's allowed. */
const fromApp = (url) =>
  new Promise((ok, no) => {
    waiting.set(++asked, { ok, no })
    post({ type: "want", id: asked, url })
  })

// ---- output, sent on as it's written so none is lost if the code has to be stopped

const MOST_OUTPUT = 100_000
let written = 0
let held = []
let sentAt = 0
let full = false
function flush() {
  if (held.length) post({ type: "output", parts: held })
  held = []
  sentAt = performance.now()
}
function say(text, error = false) {
  if (full || !text) return
  written += text.length
  if (written > MOST_OUTPUT) {
    full = true
    text = `${text.slice(0, 1000)}\n[More was printed, but left out]\n`
  }
  if (held.length && held[held.length - 1].error === error) held[held.length - 1].text += text
  else held.push({ text, error })
  if (performance.now() - sentAt > 60) flush()
}

const encoder = new TextEncoder()
const decoder = new TextDecoder()
const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i])

/** Sends back the files the code made or changed. */
function done(ok, files) {
  flush()
  post({ type: "done", ok, files: files.map(({ path, bytes }) => ({ path, bytes: bytes.slice() })) })
}

// ---- Python

const NOWHERE = "https://files.invalid/"

async function python({ core, files, entry, input, prelude }) {
  self.fetch = async (what) => {
    const { bytes, mime } = await fromApp(String(what?.url ?? what))
    return new Response(bytes, { headers: { "content-type": mime } })
  }
  const text = (name) => decoder.decode(core[name])
  // Run by name rather than imported from an address: the whole address, which would have to
  // hold the file itself, would otherwise turn up in every error.
  const script = (name, code) => (0, eval)(`(() => {${code}\n})()\n//# sourceURL=${name}`)
  const here = (code, name) => code.replace(/import\.meta\.url/g, `"${NOWHERE}${name}"`).replace(/\/\/# sourceMappingURL.*/g, "")
  const loader = here(text("pyodide.mjs"), "pyodide.mjs")
  const exported = loader.match(/export\s*\{([^}]*)\}/)[1].split(",").map((x) => x.trim().split(/\s+as\s+/))
  const loadPyodide = script("pyodide.mjs", `${loader.replace(/export\s*\{[^}]*\};?/, "")}\n;return ${exported.find((x) => (x[1] ?? x[0]) === "loadPyodide")[0]}`)
  const createPyodideModule = script("pyodide.asm.mjs", here(text("pyodide.asm.mjs"), "pyodide.asm.mjs").replace(/export default (\w+);?/, "return $1"))

  const lines = input === undefined ? [] : input.replace(/\n$/, "").split("\n")
  const out = new TextDecoder(undefined, { ignoreBOM: true })
  const err = new TextDecoder(undefined, { ignoreBOM: true })
  const py = await loadPyodide({
    indexURL: NOWHERE,
    packageBaseUrl: NOWHERE,
    lockFileContents: text("pyodide-lock.json"),
    createPyodideModule,
    env: { HOME: "/work", MPLBACKEND: "AGG", MPLCONFIGDIR: "/tmp", PYTHONDONTWRITEBYTECODE: "1" },
    stdin: () => lines.shift() ?? null,
    stdout: () => {},
    stderr: () => {},
  })
  py.setStdout({ write: (b) => (say(out.decode(b, { stream: true })), b.length), isatty: false })
  py.setStderr({ write: (b) => (say(err.decode(b, { stream: true }), true), b.length), isatty: false })

  const { FS } = py
  const root = "/work/"
  for (const f of files) {
    const folder = f.path.split("/").slice(0, -1).join("/")
    if (folder) FS.mkdirTree(root + folder)
    FS.writeFile(root + f.path, f.bytes)
  }

  const own = py.globals.get("dict")()
  py.runPython(prelude, { globals: own, filename: "<sandbox>" })
  const code = files.filter((f) => f.path.endsWith(".py")).map((f) => decoder.decode(f.bytes)).join("\n")
  const local = files.map((f) => f.path.split("/")[0].replace(/\.py$/, ""))
  const quiet = { messageCallback() {}, errorCallback() {} }
  post({ type: "stage", stage: "packages" })
  await py.loadPackagesFromImports(code, quiet)
  const others = own.get("others")(code, py.toPy(local)).toJs()
  if (others.length) {
    await py.loadPackage("micropip", quiet)
    await own.get("install")(py.toPy(others))
  }
  own.get("ready")()

  post({ type: "stage", stage: "running" })
  const ok = await own.get("run")(root + entry)
  const before = new Map(files.map((f) => [f.path, f.bytes]))
  const made = []
  const look = (folder) => {
    for (const name of FS.readdir(root + folder)) {
      if (name.startsWith(".") || name === "__pycache__") continue
      const path = folder + name
      const { mode } = FS.stat(root + path)
      if (FS.isDir(mode)) look(`${path}/`)
      else if (FS.isFile(mode)) {
        const bytes = FS.readFile(root + path)
        const was = before.get(path)
        if (!was || !same(was, bytes)) made.push({ path, bytes })
      }
    }
  }
  look("")
  done(ok, made)
}

// ---- JavaScript and TypeScript (already turned into plain CommonJS by prepare.ts)

/** A value as Node would print it. */
function show(v, depth = 0, seen = []) {
  if (typeof v === "string") return depth ? JSON.stringify(v) : v
  if (typeof v === "bigint") return `${v}n`
  if (typeof v === "function") return `[${/^class\b/.test(Function.prototype.toString.call(v)) ? "class" : "Function"} ${v.name || "(anonymous)"}]`
  if (typeof v !== "object" || v === null) return Object.is(v, -0) ? "-0" : String(v)
  if (v instanceof Error) return depth ? `[${v.name}: ${v.message}]` : trace(v)
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? "Invalid Date" : v.toISOString()
  if (v instanceof RegExp) return String(v)
  if (seen.includes(v)) return "[Circular]"
  if (depth > 3) return Array.isArray(v) ? "[Array]" : "[Object]"
  const inner = [...seen, v]
  const one = (x) => show(x, depth + 1, inner)
  const wrap = (open, items, close) => {
    const most = items.length > 100 ? [...items.slice(0, 100), `… ${items.length - 100} more`] : items
    const flat = most.join(", ")
    if (!items.length) return `${open}${close}`
    return flat.length <= 72 && !flat.includes("\n") ? `${open} ${flat} ${close}` : `${open}\n${most.map((x) => `  ${x.replace(/\n/g, "\n  ")}`).join(",\n")}\n${close}`
  }
  if (Array.isArray(v)) return wrap("[", Array.from(v, one), "]")
  if (ArrayBuffer.isView(v) && !(v instanceof DataView)) return wrap(`${v.constructor.name}(${v.length}) [`, Array.from(v.subarray(0, 101), one), "]")
  if (v instanceof Map) return wrap(`Map(${v.size}) {`, [...v].map(([k, x]) => `${one(k)} => ${one(x)}`), "}")
  if (v instanceof Set) return wrap(`Set(${v.size}) {`, [...v].map(one), "}")
  if (v instanceof Promise) return "Promise {}"
  const type = Object.getPrototypeOf(v)?.constructor?.name
  const keys = Object.keys(v).map((k) => `${/^[\w$]+$/.test(k) ? k : JSON.stringify(k)}: ${Object.getOwnPropertyDescriptor(v, k).get ? "[Getter]" : one(v[k])}`)
  return wrap(`${type && type !== "Object" ? `${type} ` : ""}{`, keys, "}")
}

/** An error with only the lines of its stack that are the user's code. */
function trace(e) {
  if (!(e instanceof Error)) return show(e, 1)
  const stack = String(e.stack ?? "")
    .split("\n")
    .filter((l) => /^\s*at /.test(l) && !/data:|blob:|<anonymous>|\bnode_modules\b/.test(l) && /\.\w+:\d+/.test(l))
    .slice(0, 8)
  const cause = e.cause === undefined ? "" : `\nCaused by: ${trace(e.cause)}`
  return `${e.name}: ${e.message}${stack.length ? `\n${stack.join("\n")}` : ""}${cause}`
}

/** console.log's %s, %d and so on, then everything else with spaces between. */
function format(args) {
  let rest = args
  let start = []
  if (typeof args[0] === "string" && /%[sdifjoOc%]/.test(args[0])) {
    rest = args.slice(1)
    start = [args[0].replace(/%([sdifjoOc%])/g, (m, k) => (k === "%" ? "%" : !rest.length ? m : k === "c" ? (rest.shift(), "") : k === "s" ? show(rest.shift()) : /[dif]/.test(k) ? String(k === "f" ? Number(rest.shift()) : Math.trunc(Number(rest.shift()) * 1e9) / 1e9) : show(rest.shift(), 1)))]
  }
  return [...start, ...rest.map((a) => show(a))].join(" ")
}

function makeConsole() {
  let indent = ""
  const counts = new Map()
  const timers = new Map()
  const line = (args, error) => say(`${indent}${format(args).replace(/\n/g, `\n${indent}`)}\n`, error)
  const log = (...a) => line(a, false)
  const warn = (...a) => line(a, true)
  const group = (...a) => (a.length && log(...a), (indent += "  "))
  return {
    log, info: log, debug: log, dir: (v) => log(v), dirxml: log, warn, error: warn,
    trace: (...a) => warn("Trace:", ...a),
    assert: (ok, ...a) => void (ok || warn("Assertion failed" + (a.length ? ":" : ""), ...a)),
    group, groupCollapsed: group, groupEnd: () => void (indent = indent.slice(2)),
    count: (k = "default") => (counts.set(k, (counts.get(k) ?? 0) + 1), log(`${k}: ${counts.get(k)}`)),
    countReset: (k = "default") => void counts.delete(k),
    time: (k = "default") => void timers.set(k, performance.now()),
    timeLog: (k = "default", ...a) => log(`${k}: ${(performance.now() - (timers.get(k) ?? 0)).toFixed(1)}ms`, ...a),
    timeEnd: (k = "default") => (log(`${k}: ${(performance.now() - (timers.get(k) ?? 0)).toFixed(1)}ms`), timers.delete(k)),
    table: (rows) => {
      if (typeof rows !== "object" || rows === null) return log(rows)
      const list = Object.entries(rows).map(([i, r]) => (typeof r === "object" && r !== null ? { "(index)": i, ...r } : { "(index)": i, Values: r }))
      const heads = [...new Set(list.flatMap(Object.keys))]
      const cells = [heads, ...list.map((r) => heads.map((h) => (h in r ? show(r[h], h === "(index)" ? 0 : 1) : "")))]
      const widths = heads.map((_, i) => Math.max(...cells.map((c) => c[i].length)))
      log(cells.map((c) => c.map((x, i) => x.padEnd(widths[i])).join(" | ").trimEnd()).flatMap((l, i) => (i ? [l] : [l, widths.map((w) => "-".repeat(w)).join("-|-")])).join("\n"))
    },
    clear() {},
  }
}

const isObject = (v) => typeof v === "object" && v !== null

/** Whether two values are the same all the way down. `loose` lets undefined properties be missing. */
function equal(a, b, loose = true) {
  if (Object.is(a, b)) return true
  if (!isObject(a) || !isObject(b)) return false
  if (a?.asymmetric || b?.asymmetric) return b.asymmetric ? b.asymmetric(a) : a.asymmetric(b)
  if (a.constructor !== b.constructor && !loose) return false
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime()
  if (a instanceof RegExp || b instanceof RegExp) return String(a) === String(b)
  if (a instanceof Error && b instanceof Error) return a.message === b.message && a.name === b.name
  if (a instanceof Map && b instanceof Map) return a.size === b.size && [...a].every(([k, v]) => b.has(k) && equal(v, b.get(k), loose))
  if (a instanceof Set && b instanceof Set) return a.size === b.size && [...a].every((v) => b.has(v) || [...b].some((w) => equal(v, w, loose)))
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const keys = (o) => Object.keys(o).filter((k) => !loose || o[k] !== undefined)
  const [ka, kb] = [keys(a), keys(b)]
  return ka.length === kb.length && ka.every((k) => Object.hasOwn(b, k) && equal(a[k], b[k], loose))
}

/** Tests written for Node, Vitest or Jest. */
function makeTests() {
  const groups = [{ name: [], before: [], after: [], first: [], last: [] }]
  const list = []
  const at = () => groups[groups.length - 1]
  const test = (name, ...rest) => {
    const fn = rest.find((x) => typeof x === "function")
    list.push({ name: [...at().name, name].join(" > "), fn, groups: [...groups] })
  }
  test.skip = test.todo = (name) => void list.push({ name, skip: true })
  test.only = test
  test.each = (rows) => (name, fn) => rows.forEach((r) => test(format([name, ...(Array.isArray(r) ? r : [r])]), () => (Array.isArray(r) ? fn(...r) : fn(r))))
  const describe = (name, ...rest) => {
    const fn = rest.find((x) => typeof x === "function")
    groups.push({ name: [...at().name, name], before: [], after: [], first: [], last: [] })
    fn?.()
    groups.pop()
  }
  describe.skip = () => {}
  describe.only = describe
  test.describe = test.suite = describe
  const hook = (kind) => (fn) => void at()[kind].push(fn)
  const [beforeEach, afterEach, beforeAll, afterAll] = ["before", "after", "first", "last"].map(hook)
  test.test = test.it = test
  Object.assign(test, { beforeEach, afterEach, before: beforeAll, after: afterAll })
  const run = async () => {
    let failed = 0
    let skipped = 0
    const begun = new Set()
    for (const t of list) {
      if (t.skip || !t.fn) {
        skipped++
        say(`- ${t.name} (skipped)\n`)
        continue
      }
      try {
        for (const g of t.groups) if (!begun.has(g)) (begun.add(g), await g.first.reduce((p, f) => p.then(f), Promise.resolve()))
        for (const g of t.groups) for (const f of g.before) await f()
        const context = { name: t.name, test: (n, f) => f(context), diagnostic: (m) => say(`${m}\n`), skip() {}, after() {}, mock: undefined }
        await t.fn(context)
        for (const g of [...t.groups].reverse()) for (const f of g.after) await f()
        say(`✓ ${t.name}\n`)
      } catch (e) {
        failed++
        say(`✗ ${t.name}\n  ${trace(e).replace(/\n/g, "\n  ")}\n`, true)
      }
    }
    for (const g of begun) for (const f of g.last) await f()
    if (list.length) say(`${list.length - failed - skipped} passed, ${failed} failed${skipped ? `, ${skipped} skipped` : ""}\n`, failed > 0)
    return failed === 0
  }

  const expect = (got, note) => {
    const check = (name, not, test) => (...args) => {
      const ok = test(...args)
      if (ok === not) throw new Error(`${note ? `${note}: ` : ""}expected ${show(got, 1)} ${not ? "not " : ""}${name}${args.length ? ` ${args.map((a) => show(a, 1)).join(", ")}` : ""}`)
    }
    const thrown = (want) => {
      let e
      try {
        if (typeof got === "function") got()
        else e = got
      } catch (x) {
        e = x ?? new Error("threw nothing")
      }
      if (e === undefined) return false
      const message = String(e?.message ?? e)
      return want === undefined || (typeof want === "string" ? message.includes(want) : want instanceof RegExp ? want.test(message) : typeof want === "function" ? e instanceof want : message === want?.message)
    }
    const at = (o, path) => (Array.isArray(path) ? path : String(path).split(".")).reduce((x, k) => (x == null ? undefined : x[k]), o)
    const matches = (a, b) => (isObject(b) && isObject(a) && !b.asymmetric && !Array.isArray(b) ? Object.keys(b).every((k) => matches(a[k], b[k])) : Array.isArray(b) && Array.isArray(a) ? a.length === b.length && b.every((x, i) => matches(a[i], x)) : equal(a, b))
    const TESTS = {
      toBe: ["to be", (w) => Object.is(got, w)], toEqual: ["to equal", (w) => equal(got, w)], toStrictEqual: ["to strictly equal", (w) => equal(got, w, false)],
      toBeTruthy: ["to be truthy", () => !!got], toBeFalsy: ["to be falsy", () => !got], toBeNull: ["to be null", () => got === null], toBeUndefined: ["to be undefined", () => got === undefined], toBeDefined: ["to be defined", () => got !== undefined], toBeNaN: ["to be NaN", () => Number.isNaN(got)],
      toBeGreaterThan: ["to be greater than", (w) => got > w], toBeGreaterThanOrEqual: ["to be at least", (w) => got >= w], toBeLessThan: ["to be less than", (w) => got < w], toBeLessThanOrEqual: ["to be at most", (w) => got <= w],
      toBeCloseTo: ["to be close to", (w, d = 2) => Math.abs(got - w) < 10 ** -d / 2], toBeInstanceOf: ["to be an instance of", (w) => got instanceof w], toBeTypeOf: ["to be of type", (w) => typeof got === w],
      toContain: ["to contain", (w) => (typeof got === "string" ? got.includes(w) : [...got].includes(w))], toContainEqual: ["to contain", (w) => [...got].some((x) => equal(x, w))], toHaveLength: ["to have length", (w) => got?.length === w],
      toHaveProperty: ["to have property", (...a) => (a.length > 1 ? equal(at(got, a[0]), a[1]) : at(got, a[0]) !== undefined)], toMatch: ["to match", (w) => (typeof w === "string" ? got.includes(w) : w.test(got))], toMatchObject: ["to match", (w) => matches(got, w)],
      toThrow: ["to throw", thrown], toThrowError: ["to throw", thrown],
    }
    const make = (not) => Object.fromEntries(Object.entries(TESTS).map(([k, [name, f]]) => [k, check(name, not, f)]))
    const later = (wanted) => new Proxy({}, { get: (_, k) => (k === "not" ? later(wanted === "resolves" ? "notResolves" : "notRejects") : async (...a) => {
      let value
      let threw = false
      try { value = await (typeof got === "function" ? got() : got) } catch (e) { threw = true; value = e }
      if (threw !== /rejects/i.test(wanted)) throw new Error(threw ? `expected it to resolve, but it failed: ${trace(value)}` : "expected it to fail, but it resolved")
      const e = expect(value, note)
      return (/^not/.test(wanted) ? e.not : e)[k](...a)
    }) })
    return { ...make(false), not: make(true), resolves: later("resolves"), rejects: later("rejects") }
  }
  const like = (asymmetric) => ({ asymmetric })
  Object.assign(expect, {
    any: (T) => like((v) => (v != null && (Object(v) instanceof T)) || typeof v === T.name.toLowerCase()), anything: () => like((v) => v != null),
    objectContaining: (o) => like((v) => isObject(v) && Object.keys(o).every((k) => equal(v[k], o[k]))), arrayContaining: (l) => like((v) => Array.isArray(v) && l.every((x) => v.some((y) => equal(y, x)))),
    stringContaining: (s) => like((v) => String(v).includes(s)), stringMatching: (r) => like((v) => new RegExp(r).test(v)), closeTo: (n, d = 2) => like((v) => Math.abs(v - n) < 10 ** -d / 2),
  })
  const spy = (fn = () => undefined) => {
    const once = []
    const f = function (...a) {
      f.mock.calls.push(a)
      const result = (once.length ? once.shift() : fn).apply(this, a)
      f.mock.results.push({ type: "return", value: result })
      return result
    }
    f.mock = { calls: [], results: [] }
    return Object.assign(f, { mockReturnValue: (v) => ((fn = () => v), f), mockResolvedValue: (v) => ((fn = async () => v), f), mockImplementation: (g) => ((fn = g), f), mockReturnValueOnce: (v) => (once.push(() => v), f), mockClear: () => ((f.mock.calls = []), f) })
  }
  const api = { test, it: test, describe, suite: describe, expect, beforeEach, afterEach, beforeAll, afterAll, before: beforeAll, after: afterAll }
  return { run, api: { ...api, vi: { fn: spy }, jest: { fn: spy } }, node: Object.assign(test, api, { default: test, mock: { fn: spy } }) }
}

class Exit extends Error {
  constructor(code) {
    super(`process.exit(${code})`)
    this.code = code
  }
}

const cleanPath = (p) => {
  const out = []
  for (const part of String(p instanceof URL ? p.pathname : p).replace(/^file:\/\//, "").split("/")) {
    if (part === "..") out.pop()
    else if (part && part !== ".") out.push(part)
  }
  return out.join("/")
}

/** Node's fs, on the files of this run. */
function makeFs(disk) {
  const folders = new Set([""])
  const missing = (path, doing) => Object.assign(new Error(`ENOENT: no such file or directory, ${doing} '${path}'`), { code: "ENOENT", path })
  const within = (path) => [...disk.keys(), ...folders].filter((p) => p !== path && (path ? p.startsWith(`${path}/`) : p))
  const isFolder = (path) => folders.has(path) || within(path).length > 0
  const encoding = (o) => (typeof o === "string" ? o : o?.encoding)
  const bytesOf = (data) => (typeof data === "string" ? encoder.encode(data) : data instanceof ArrayBuffer ? new Uint8Array(data) : ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice() : encoder.encode(String(data)))
  const read = (p, o) => {
    const bytes = disk.get(cleanPath(p))
    if (!bytes) throw missing(p, "open")
    return encoding(o) ? decoder.decode(bytes) : self.Buffer ? self.Buffer.from(bytes) : Object.assign(bytes.slice(), { toString: () => decoder.decode(bytes) })
  }
  const stat = (p) => {
    const path = cleanPath(p)
    if (!disk.has(path) && !isFolder(path)) throw missing(p, "stat")
    return { size: disk.get(path)?.length ?? 0, isFile: () => disk.has(path), isDirectory: () => !disk.has(path), isSymbolicLink: () => false, mtime: new Date(), mtimeMs: Date.now() }
  }
  const sync = {
    readFile: read,
    writeFile: (p, data) => void disk.set(cleanPath(p), bytesOf(data)),
    appendFile: (p, data) => {
      const old = disk.get(cleanPath(p)) ?? new Uint8Array()
      const more = bytesOf(data)
      const all = new Uint8Array(old.length + more.length)
      all.set(old)
      all.set(more, old.length)
      disk.set(cleanPath(p), all)
    },
    readdir: (p, o) => {
      const path = cleanPath(p)
      if (!isFolder(path)) throw missing(p, "scandir")
      const names = [...new Set(within(path).map((x) => x.slice(path ? path.length + 1 : 0)).map((x) => (o?.recursive ? x : x.split("/")[0])))].sort()
      return o?.withFileTypes ? names.map((name) => ({ name, ...stat(path ? `${path}/${name}` : name) })) : names
    },
    mkdir: (p) => void cleanPath(p).split("/").reduce((a, b) => (folders.add(a ? `${a}/${b}` : b), a ? `${a}/${b}` : b), ""),
    rm: (p, o) => {
      const path = cleanPath(p)
      if (!disk.has(path) && !isFolder(path) && !o?.force) throw missing(p, "rm")
      for (const x of [path, ...within(path)]) (disk.delete(x), folders.delete(x))
    },
    copyFile: (a, b) => sync.writeFile(b, read(a)),
    rename: (a, b) => (sync.writeFile(b, read(a)), sync.rm(a)),
    access: (p) => void stat(p),
    stat,
  }
  sync.unlink = sync.rmdir = sync.rm
  sync.lstat = stat
  const fs = { existsSync: (p) => disk.has(cleanPath(p)) || isFolder(cleanPath(p)), promises: {}, constants: {} }
  for (const [name, f] of Object.entries(sync)) {
    fs[`${name}Sync`] = f
    fs.promises[name] = async (...a) => f(...a)
    fs[name] = (...a) => {
      const back = a.pop()
      try {
        const result = f(...a)
        queueMicrotask(() => back(null, result))
      } catch (e) {
        queueMicrotask(() => back(e))
      }
    }
  }
  return fs
}

const REACHES_OUT = new Set(["http", "https", "http2", "net", "tls", "dns", "dgram", "child_process", "cluster", "worker_threads", "readline", "readline/promises", "inspector", "repl", "vm"])

async function script({ files, entry, packages, input }) {
  const disk = new Map(files.map((f) => [f.path, f.bytes]))
  const before = new Map(disk)
  const code = new Map(files.filter((f) => f.code !== undefined).map((f) => [f.path, f]))
  const console = (self.console = makeConsole())
  const tests = makeTests()
  const fs = makeFs(disk)
  const started = performance.now()
  const lines = input === undefined ? [] : input.split("\n")
  const nextLine = (question = "") => {
    if (question) say(String(question))
    const line = lines.shift() ?? null
    if (question) say(`${line ?? ""}\n`)
    return line
  }

  // Timers are counted, so it's clear when the code has finished.
  const live = new Set()
  const timer = (start, stop, repeats) => {
    const set = (fn, ms, ...a) => {
      const id = start((...x) => {
        if (!repeats) live.delete(id)
        try {
          const r = fn(...a, ...x)
          if (r instanceof Promise) r.catch(failed)
        } catch (e) {
          failed(e)
        }
      }, ms)
      live.add(id)
      return id
    }
    const clear = (id) => (live.delete(id), stop(id))
    return [set, clear]
  }
  const [setT, clearT] = timer(realTimeout, self.clearTimeout.bind(self), false)
  const [setI, clearI] = timer(self.setInterval.bind(self), self.clearInterval.bind(self), true)
  Object.assign(self, { setTimeout: setT, clearTimeout: clearT, setInterval: setI, clearInterval: clearI, setImmediate: (fn, ...a) => setT(fn, 0, ...a), clearImmediate: clearT, requestAnimationFrame: undefined })
  self.fetch = async () => {
    throw new TypeError("There's no internet in this sandbox, so fetch can't be used here")
  }
  self.prompt = nextLine
  self.alert = (m) => console.log(m)
  if (self.crypto && !self.crypto.randomUUID) {
    const hex = (n) => n.toString(16).padStart(2, "0")
    self.crypto.randomUUID = () => {
      const b = self.crypto.getRandomValues(new Uint8Array(16))
      b[6] = (b[6] & 15) | 64
      b[8] = (b[8] & 63) | 128
      return [...b].map(hex).join("").replace(/^(.{8})(.{4})(.{4})(.{4})/, "$1-$2-$3-$4-")
    }
  }

  let ok = true
  let exit
  const failed = (e) => {
    if (e instanceof Exit) exit ??= e.code
    else if (exit === undefined) {
      ok = false
      say(`${trace(e)}\n`, true)
    }
  }
  self.addEventListener("unhandledrejection", (e) => (e.preventDefault(), failed(e.reason)))
  self.addEventListener("error", (e) => (e.preventDefault(), failed(e.error ?? new Error(e.message))))

  const process = {
    argv: ["node", `/${entry}`], env: {}, platform: "linux", pid: 1, version: "v22.0.0", versions: { node: "22.0.0" }, exitCode: undefined,
    cwd: () => "/", uptime: () => (performance.now() - started) / 1000, memoryUsage: () => ({ heapUsed: 0, rss: 0 }), on() { return process }, once() { return process }, off() { return process }, emitWarning: (w) => console.warn(w),
    exit: (c) => { throw new Exit(Number(c ?? process.exitCode ?? 0)) },
    nextTick: (fn, ...a) => queueMicrotask(() => fn(...a)),
    hrtime: Object.assign((from) => { const n = performance.now() - started; const s = Math.floor(n / 1000); const r = [s, Math.round((n % 1000) * 1e6)]; return from ? [r[0] - from[0], r[1] - from[1]] : r }, { bigint: () => BigInt(Math.round((performance.now() - started) * 1e6)) }),
    stdout: { write: (s) => (say(typeof s === "string" ? s : decoder.decode(s)), true), isTTY: false, columns: 80 }, stderr: { write: (s) => (say(String(s), true), true), isTTY: false },
    stdin: { isTTY: false, on() {} },
  }
  Object.assign(self, { process, global: self, ...tests.api })

  // Packages are fetched before anything runs, since require() can't wait.
  post({ type: "stage", stage: "packages" })
  const outside = new Map()
  await Promise.all(
    packages.map(async ({ name, url }) => {
      try {
        outside.set(name, await import(url))
      } catch (e) {
        outside.set(name, new Error(`The package "${name}" couldn't be loaded here (${String(e?.message ?? e).slice(0, 200)})`))
      }
    }),
  )
  const buffer = outside.get("buffer")
  if (buffer && !(buffer instanceof Error)) self.Buffer = buffer.Buffer

  const builtin = (name) => {
    const n = name.replace(/^node:/, "")
    if (n === "fs") return fs
    if (n === "fs/promises") return fs.promises
    if (n === "process") return process
    if (n === "test") return tests.node
    if (n === "vitest" || n === "@jest/globals" || n === "bun:test") return tests.api
    if (n === "timers/promises") return { setTimeout: (ms, v) => new Promise((r) => setT(() => r(v), ms)), setImmediate: (v) => Promise.resolve(v) }
    if (n === "perf_hooks") return { performance }
    if (n === "prompt-sync") return () => nextLine
    if (REACHES_OUT.has(n)) throw new Error(`"${n}" isn't available in this sandbox: there's no network, keyboard or other programs here`)
    return undefined
  }
  const loaded = new Map()
  const find = (path) => ["", ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".json", "/index.ts", "/index.tsx", "/index.js"].map((e) => path + e).find((p) => disk.has(p)) ?? (/\.[mc]?js$/.test(path) ? [path.replace(/js$/, "ts"), path.replace(/js$/, "tsx")].find((p) => disk.has(p)) : undefined)
  const requireFrom = (from, module) => {
    const esm = code.get(from)?.esm
    const need = (name) => {
      const own = builtin(name)
      if (own) return esm && !("default" in own && own.__esModule) ? { __esModule: true, default: own, ...own } : own
      if (/^[./]/.test(name)) {
        const base = name.startsWith("/") ? name : `${from.split("/").slice(0, -1).join("/")}/${name}`
        const path = find(cleanPath(base))
        if (!path) throw new Error(`Can't find "${name}", which ${from} asks for`)
        return load(path).exports
      }
      const got = outside.get(name) ?? outside.get(name.replace(/^node:/, ""))
      if (!got) throw new Error(`The package "${name}" isn't available here`)
      if (got instanceof Error) throw got
      // What an import gets, and what a plain require() does.
      return esm ? { __esModule: true, ...got, default: got.default ?? got } : (got.default ?? got)
    }
    need.main = module
    need.resolve = (n) => n
    return need
  }
  let main
  const compile = (path, entryPoint) => (0, eval)(`(${entryPoint ? "async " : ""}function (module, exports, require, __filename, __dirname, __meta) {${code.get(path).code}\n})\n//# sourceURL=${path}`)
  const load = (path, entryPoint = false) => {
    const known = loaded.get(path)
    if (known) return known
    const module = { exports: {}, id: path, filename: `/${path}` }
    loaded.set(path, module)
    if (path.endsWith(".json")) module.exports = JSON.parse(decoder.decode(disk.get(path)))
    else if (!code.has(path)) module.exports = { __esModule: true, default: decoder.decode(disk.get(path)) }
    else {
      main ??= module
      const folder = `/${path.split("/").slice(0, -1).join("/")}`
      const result = compile(path, entryPoint).call(module.exports, module, module.exports, requireFrom(path, main), `/${path}`, folder, { url: `file:///${path}`, main: entryPoint, filename: `/${path}`, dirname: folder, env: {} })
      if (entryPoint) module.finished = result
    }
    return module
  }

  post({ type: "stage", stage: "running" })
  try {
    await load(entry, true).finished
  } catch (e) {
    failed(e)
  }
  // Until nothing is left to happen.
  const quiet = () => new Promise((r) => realTimeout(r, 0))
  const settle = async () => {
    for (let calm = 0; calm < 3 && exit === undefined; ) {
      await quiet()
      if (live.size) calm = 0
      else calm++
    }
  }
  await settle()
  if (exit === undefined && !(await tests.run())) ok = false
  await settle()
  const status = exit ?? process.exitCode ?? 0
  if (status) {
    ok = false
    say(`(It ended with exit code ${status})\n`, true)
  }
  done(ok, [...disk].filter(([path, bytes]) => !before.has(path) || !same(before.get(path), bytes)).map(([path, bytes]) => ({ path, bytes })))
}

self.onmessage = async ({ data }) => {
  if (data.type === "have") {
    const w = waiting.get(data.id)
    waiting.delete(data.id)
    return data.error ? w?.no(new TypeError(data.error)) : w?.ok(data)
  }
  if (data.type !== "run") return
  try {
    ;(0, eval)("1")
  } catch {
    return post({ type: "broke", message: "Running code isn't allowed on this page" })
  }
  try {
    await (data.language === "python" ? python(data) : script(data))
  } catch (e) {
    flush()
    post({ type: "broke", message: String(e?.message ?? e).slice(0, 2000) })
  }
}
post({ type: "up" })
