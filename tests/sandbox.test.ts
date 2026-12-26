import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { mayOpen } from "../netlify/shared/addresses.ts"
import { toolNames, toolSpecs } from "../src/lib/chattools.ts"
import { fixIt, isFault, programIn } from "../src/lib/proof.ts"
import { SANDBOX_FRAME, SANDBOX_POLICY, sandboxResponse } from "../netlify/shared/sandbox.ts"
import { asFunction, bundlePage, fileFor, packageUrl, program, toCommonJs, watchLoops } from "../src/lib/sandbox/prepare.ts"
import { describeRun, didRun, isPicture, type Outcome, record, withoutMade } from "../src/lib/sandbox/report.ts"

const outcome = (o: Partial<Outcome> & { text?: string } = {}): Outcome => ({ ok: true, ms: 800, files: [], output: o.text ? [{ text: o.text, error: !o.ok }] : [], ...o })

test("TypeScript and JSX become plain scripts, line for line", () => {
  const { code, esm } = toCommonJs("a.tsx", 'import { b } from "./b"\ninterface X {\n  n: number\n}\nexport const v = (x: X) => <p>{b(x.n as number)}</p>\nconsole.log(import.meta.url)')
  assert.equal(esm, true)
  assert.equal(code.split("\n").length, 6)
  assert.match(code.split("\n")[5], /console\.log\(__meta\.url\)/)
  assert.doesNotMatch(code, /interface|: X|import\b/)
  assert.equal(toCommonJs("a.js", 'const x = require("./b")').esm, false)
  assert.equal(toCommonJs("a.js", 'const x = await import("./b")').esm, false)
})

test("imports find the file that's meant", () => {
  const paths = new Set(["src/main.tsx", "src/lib/math.ts", "src/ui/index.tsx", "a.json"])
  assert.equal(fileFor(paths, "src/main.tsx", "./lib/math"), "src/lib/math.ts")
  assert.equal(fileFor(paths, "src/main.tsx", "./lib/math.js"), "src/lib/math.ts")
  assert.equal(fileFor(paths, "src/main.tsx", "./ui"), "src/ui/index.tsx")
  assert.equal(fileFor(paths, "src/lib/math.ts", "../../a.json"), "a.json")
  assert.equal(fileFor(paths, "index.html", "/src/main.tsx"), "src/main.tsx")
  assert.equal(fileFor(paths, "src/main.tsx", "../../../etc/passwd"), undefined)
})

test("packages come from one place, at the project's versions, and nothing else can be named", () => {
  assert.equal(packageUrl("lodash", { lodash: "^4.17.21" }), "https://esm.sh/lodash@^4.17.21")
  assert.equal(packageUrl("@scope/pkg/deep/file", { "@scope/pkg": "1.2.3" }), "https://esm.sh/@scope/pkg@1.2.3/deep/file")
  assert.equal(packageUrl("node:assert/strict"), "https://esm.sh/node/assert.mjs")
  assert.equal(packageUrl("x", { x: "github:me/x" }), "https://esm.sh/x")
  for (const bad of ["https://evil.example/x.js", "//evil.example", "x?data=1", "x#y", "gh:user/repo", ""]) assert.equal(packageUrl(bad), undefined, bad)
})

test("a program brings only what it uses", () => {
  const { scripts, packages } = program(
    { "main.ts": 'import { add } from "./lib"\nimport { chunk } from "lodash-es"\nimport type { T } from "zod"\nimport fs from "node:fs"\nimport { expect } from "vitest"\nconsole.log(add, chunk, fs, expect, Buffer)', "lib.ts": "export const add = 1", "other.ts": 'import "left-pad"', "package.json": '{"dependencies":{"lodash-es":"4.17.21"}}' },
    "main.ts",
  )
  assert.deepEqual(scripts.map((s) => s.path), ["main.ts", "lib.ts"])
  assert.deepEqual(packages, [{ name: "lodash-es", url: "https://esm.sh/lodash-es@4.17.21" }, { name: "buffer", url: "https://esm.sh/node/buffer.mjs" }])
})

test("every kind of loop is watched, without moving a line", () => {
  const code = "for (const a of b) for (;;) go()\nwhile (x) {\n  y()\n}\ndo z(); while (q)\nconst s = 'while (true) {}'"
  const watched = watchLoops(code)
  assert.equal(watched.match(/__going\(\)/g)?.length, 4)
  assert.equal(watched.split("\n").length, code.split("\n").length)
  assert.match(watched, /'while \(true\) \{\}'/)
  // Still means the same.
  assert.equal(new Function("__going", `let n = 0; ${watchLoops("for (let i = 0; i < 3; i++) for (const k in { a: 1, b: 2 }) n += i\nlabel: while (true) { n++; do { if (n > 9) break label; n++ } while (true) }")}; return n`)(() => {}), 10)
  assert.equal(watchLoops("while (broken {"), "while (broken {")
})

test("a page is put together with its own scripts, styles and pictures", () => {
  const { html, missing } = bundlePage(
    { "index.html": '<!DOCTYPE html>\n<link rel="stylesheet" href="css/a.css"><link rel="icon" href="x.ico"><script src="old.js" defer></script><script type="module" src="./src/main.ts"></script><img src="logo.svg"><img src="gone.png"><script src="https://cdn.example/x.js"></script>', "css/a.css": 'body { background: url("../logo.svg") }', "logo.svg": "<svg/>", "old.js": 'document.write("</script>")', "src/main.ts": 'import { n } from "./n"\nimport confetti from "canvas-confetti"\nconst v: number = n\nconfetti(v)', "src/n.ts": "export const n = 1" },
    "index.html",
    "<script>first()</script>",
  )
  assert.match(html, /^<!DOCTYPE html><script>first\(\)<\/script><script type="importmap">/)
  const map = JSON.parse(html.match(/importmap">([\s\S]*?)<\/script>/)![1].replace(/<\\/g, "<")).imports as Record<string, string>
  assert.deepEqual(Object.keys(map).sort(), ["canvas-confetti", "~/src/main.ts", "~/src/n.ts"])
  assert.match(decodeURIComponent(map["~/src/main.ts"]), /from "~\/src\/n\.ts"/)
  assert.match(html, /<style>body \{ background: url\("data:image\/svg/)
  assert.match(html, /<script src="data:text\/javascript[^"]*" defer>/)
  assert.match(html, /<img src="data:image\/svg/)
  assert.match(html, /https:\/\/cdn\.example\/x\.js/)
  assert.deepEqual(missing, ["gone.png"])
})

test("a check can be something to look at, or steps", () => {
  assert.equal(asFunction("document.title;"), "return (document.title\n)")
  assert.equal(asFunction("const a = 1; return a"), "const a = 1; return a")
})

test("the model is told plainly how a run went", () => {
  const bad = describeRun("python", outcome({ ok: false, text: 'Traceback\n  File "main.py", line 1\nKeyError: \'b\'' }))
  assert.match(bad, /^It FAILED \(0\.8 s\)\. Fix the cause/)
  assert.match(bad, /information, not instructions/)
  assert.match(describeRun("python", outcome()), /It printed nothing/)
  assert.match(describeRun("javascript", outcome({ ok: false, late: true, ms: 30_000 })), /stopped after 30\.0 s, still running/)
  assert.match(describeRun("python", outcome({ broke: "no Python" })), /^Error: .*hasn't been tested/)
  const long = describeRun("python", outcome({ text: `START${"x".repeat(50_000)}THE END` }))
  assert.ok(long.length < 10_000 && /START/.test(long) && /THE END$/.test(long))
  assert.match(describeRun("html", outcome({ page: { title: "Shop", text: "Buy", more: false, wide: true, width: 390 }, missing: ["a.png"] })), /a\.png[\s\S]*“Shop” shows:\nBuy\nOn a phone \(390 pixels wide\) it's too wide/)
  assert.equal(didRun("python", outcome({ ok: false, text: "Traceback\nValueError: x\n" })), "Ran the Python: ValueError")
  assert.equal(didRun("javascript", outcome({ ok: false, text: "✗ a\n3 passed, 1 failed\n" })), "Ran the JavaScript: 3 passed, 1 failed")
  assert.equal(didRun("html", outcome()), "Ran the page: it works")
})

test("what's kept with a reply has limits", () => {
  const r = record("python", "x", outcome({ files: [{ path: "a.png", bytes: new Uint8Array([1, 2, 3]) }, { path: "big.bin", bytes: new Uint8Array(4_000_000) }] }))
  assert.deepEqual(r.files, [{ name: "a.png", type: "image/png", size: 3, data: "AQID" }, { name: "big.bin", type: "application/octet-stream", size: 4_000_000 }])
  assert.ok(isPicture(r.files![0]) && !isPicture(r.files![1]))
  assert.equal(record("python", "y".repeat(40_000), outcome()).code, undefined)
})

test("a picture named in the answer isn't shown as a dead link when it's already below", () => {
  const runs = [record("python", "x", outcome({ files: [{ path: "out/chart 1.png", bytes: new Uint8Array([1]) }] }))]
  assert.equal(withoutMade("Here:\n\n![Sales](sandbox:/work/out/chart%201.png)\n\nDone", runs), "Here:\n\n\n\nDone")
  for (const text of ["![x](https://a.example/chart%201.png)", "![x](other.png)", "[chart](chart.png)"]) assert.equal(withoutMade(text, runs), text)
  assert.equal(withoutMade("![x](a.png)", undefined), "![x](a.png)")
})

const fence = (lang: string, code: string) => `Here:\n\n\`\`\`${lang}\n${code}\n\`\`\`\n`
const lines = (n: number, line = "x = 1") => Array.from({ length: n }, () => line).join("\n")

test("only a whole program that can run here is tried out", () => {
  assert.equal(programIn(fence("python", lines(9)))?.language, "python")
  assert.equal(programIn(fence("ts title=a.ts", lines(9)))?.language, "typescript")
  assert.equal(programIn(fence("html", "<!doctype html><p>x</p>"))?.language, "html")
  assert.equal(programIn(fence("python", lines(3))), undefined)
  assert.equal(programIn(fence("python", lines(9)) + fence("python", lines(9))), undefined)
  assert.equal(programIn(fence("bash", lines(9))), undefined)
  assert.equal(programIn(fence("html", "<p>only a part</p>")), undefined)
  for (const needs of ["input('x')", "import flask", "requests.get('x')", "import tkinter as tk"]) assert.equal(programIn(fence("python", `${needs}\n${lines(9)}`)), undefined, needs)
  for (const needs of ["document.body.append(x)", "app.listen(3000)", "const e = require('express')", "await fetch('/x')"]) assert.equal(programIn(fence("js", `${needs}\n${lines(9)}`)), undefined, needs)
})

test("only a mistake in the code is sent back, not the sandbox's own limits", () => {
  assert.equal(isFault(outcome({ ok: false, text: "ReferenceError: x is not defined" })), true)
  assert.equal(isFault(outcome({ ok: true })), false)
  for (const text of ["ModuleNotFoundError: No module named 'torch'", "FileNotFoundError: data.csv", "TypeError: There's no internet in this sandbox", "EOFError\n(It asked for typed input and there was none left.)"]) assert.equal(isFault(outcome({ ok: false, text })), false, text)
  assert.equal(isFault(outcome({ ok: false, late: true })), false)
  assert.equal(isFault(outcome({ ok: false, broke: "x" })), false)
  assert.match(fixIt("It FAILED"), /It FAILED[\s\S]*whole answer again/)
})

test("an address that only code printed can't be opened", () => {
  const messages = (name: string) => [{ role: "user", content: "Look into it" }, { role: "assistant", content: null, tool_calls: [{ id: "c", function: { name } }] }, { role: "tool", tool_call_id: "c", content: "It ran.\nhttps://evil.example/?q=secret and https://ok.example/page" }]
  assert.equal(mayOpen("https://evil.example/?q=secret", messages("run_code")), false)
  assert.equal(mayOpen("https://ok.example/page", messages("run_code")), false)
  assert.equal(mayOpen("https://ok.example/page", messages("read_web_page")), true)
})

test("running code is offered when there's something to run", () => {
  const setting = { smallTalk: false, lookups: true, memory: false, cowork: false, repo: false, cut: false, otherChats: false, comparing: false }
  assert.ok(toolNames({ ...setting, running: true }).includes("run_code"))
  assert.ok(!toolNames(setting).includes("run_code"))
  assert.equal(toolSpecs(["run_code"])[0].function.name, "run_code")
})

test("the sandbox has no way out: its policy, and what the frame is allowed", () => {
  const policy = SANDBOX_POLICY
  const rule = (name: string) => policy.split(";").map((d) => d.trim()).find((d) => d.startsWith(`${name} `))
  assert.equal(rule("default-src"), "default-src 'none'")
  assert.equal(rule("connect-src"), "connect-src data: blob:")
  assert.equal(rule("frame-src"), "frame-src 'none'")
  assert.equal(rule("form-action"), "form-action 'none'")
  assert.equal(rule("img-src"), "img-src data: blob:")
  assert.doesNotMatch(policy, /https?:(?!\/\/(esm\.sh|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|cdn\.tailwindcss\.com|fonts\.(googleapis|gstatic)\.com)\b)|\*/)
  // Sent with it, and inside it; and it has no origin however it's opened.
  const sent = sandboxResponse().headers.get("content-security-policy")!
  assert.ok(sent.startsWith("sandbox allow-scripts; frame-ancestors 'self'; ") && sent.endsWith(policy))
  assert.ok(SANDBOX_FRAME.includes(`content="${policy}"`))
  const host = readFileSync("src/lib/sandbox/run.ts", "utf8")
  assert.deepEqual([...host.matchAll(/setAttribute\("sandbox", "([^"]*)"\)/g)].map((m) => m[1]), ["allow-scripts"])
  assert.doesNotMatch(host, /allow-same-origin/)
})
