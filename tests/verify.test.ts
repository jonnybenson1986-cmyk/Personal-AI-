import assert from "node:assert/strict"
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { test } from "node:test"
import { filesNeeded, importsOf, rankFiles, relatedFiles } from "../src/lib/codecontext.ts"
import { diffLines, diffRows } from "../src/lib/diff.ts"
import { checkFiles, describeProblem, elidedLine } from "../src/lib/verify.ts"

const repo = (files: Record<string, string>) => ({ before: (p: string) => files[p], paths: new Set(Object.keys(files)) })
const one = (path: string, content: string, files: Record<string, string> = {}) => checkFiles([{ path, content }], repo(files))

test("this app's own source passes the checks, so real code isn't flagged", () => {
  const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? walk(join(dir, d.name)) : [join(dir, d.name)]))
  const files = [...walk("src"), ...walk("netlify"), ...walk("tests"), ...walk("scripts"), "index.html", "package.json", "tsconfig.json", "vite.config.ts"].filter((f) => /\.(tsx?|mts|css|html|json|js|py)$/.test(f))
  assert.ok(files.length > 70)
  const changes = files.map((path) => ({ path, content: readFileSync(path, "utf8") }))
  // Fixtures in the tests hold broken code and imports on purpose, so only their syntax counts.
  const problems = checkFiles(changes, { before: () => undefined, paths: new Set(files) }).filter((p) => !p.path.startsWith("tests/") || /syntax/.test(p.message))
  assert.deepEqual(problems.map(describeProblem), [])
})

test("broken files are caught, with the line", () => {
  assert.match(describeProblem(one("a.ts", "export const a = {\n  b: 1,\n")[0]), /^a\.ts:\d+ has a syntax error/)
  assert.equal(one("a.tsx", "export const A = () => <div><b>x</div>\n").length, 1)
  assert.equal(one("a.css", ".a { color: red;\n.b { color: blue }\n").length, 1)
  assert.equal(one("a.py", "def f(:\n  return 1\n").length, 1)
  assert.match(one("a.json", '{"a": 1,}')[0].message, /valid JSON/)
  assert.deepEqual(one("tsconfig.json", '{\n  // comment\n  "a": "http://x", /* b */\n}'), [])
  assert.deepEqual(one("notes.txt", "anything {{{"), [])
})

test("modern syntax isn't mistaken for an error", () => {
  assert.deepEqual(one("a.ts", 'let x!: string\nconst f = (u): u is string => !!u\nenum A { B }\nconst o = { a: 1 } satisfies object\nabstract class C { declare y: number; #p = 1 }\nawait f("")\n'), [])
  assert.deepEqual(one("a.jsx", "export default function A() { return <><p>{a?.b ?? 1}</p></> }\n"), [])
  assert.deepEqual(one("a.js", 'const x = require("fs")\nmodule.exports = { x }\nconst A = () => <div />\n'), [])
})

test("a file that was already unreadable isn't blamed on the change", () => {
  assert.deepEqual(one("a.ts", "const x = @@@ 2\n", { "a.ts": "const x = @@@ 1\n" }), [])
})

test("code left out with a comment is caught, but ordinary comments aren't", () => {
  for (const line of ["// ... rest of the code", "  // ...existing code...", "/* existing styles unchanged */", "{/* ... rest of the component */}", "<!-- rest of the content stays the same -->", "# ... other functions remain the same", "// rest of file unchanged"])
    assert.equal(elidedLine(`const a = 1\n${line}\n`), 2, line)
  for (const line of ["// Rest on Sundays", "// existing users keep their plan", "// The other option is slower", "# Previous results are cached", "// ...and then we wait"]) assert.equal(elidedLine(line), undefined, line)
  assert.equal(elidedLine("// ... rest of the code", "// ... rest of the code"), undefined)
})

test("imports are followed, and ones that lead nowhere are reported", () => {
  const files = { "src/app.ts": "", "src/lib/util.ts": "", "src/ui/index.tsx": "", "src/styles.css": "" }
  const text = 'import a from "./lib/util"\nimport { b } from "./ui"\nimport "./styles.css"\nimport x from "react"\nimport c from "./lib/util.js"\nconst d = import("./gone")\n'
  const { found, missing } = importsOf("src/app.ts", text, new Set(Object.keys(files)))
  assert.deepEqual(found, ["src/lib/util.ts", "src/ui/index.tsx", "src/styles.css"])
  assert.deepEqual(missing, [{ spec: "./gone", line: 6 }])
  assert.match(one("src/app.ts", text, files)[0].message, /`\.\/gone`, which doesn't exist/)
  // Files made in the same change count, and an incomplete file list means no guesses.
  assert.deepEqual(checkFiles([{ path: "src/a.ts", content: 'import "./b"\n' }, { path: "src/b.ts", content: "export {}\n" }], repo(files)), [])
  assert.deepEqual(checkFiles([{ path: "src/a.ts", content: 'import "./b"\n' }], { before: () => undefined }), [])
})

test("a file that shrinks a lot gets a warning, not an error", () => {
  const long = Array.from({ length: 100 }, (_, i) => `const a${i} = ${i}`).join("\n")
  const [p] = one("a.ts", "const a = 1\n", { "a.ts": long })
  assert.equal(p.warning, true)
})

test("the AI is shown chosen files first, then named ones, then likely ones", () => {
  const all = ["package.json", "src/app.ts", "src/components/Sidebar.tsx", "src/lib/theme.ts", "src/styles.css", "package-lock.json", "docs/theme.png"]
  assert.deepEqual(rankFiles({ request: "Add a dark theme toggle to Sidebar.tsx", all, open: "src/app.ts", changed: ["src/styles.css"], pinned: ["package.json", "deleted.ts"] }), [
    "package.json",
    "src/app.ts",
    "src/components/Sidebar.tsx",
    "src/styles.css",
    "src/lib/theme.ts",
  ])
  assert.deepEqual(rankFiles({ request: "install zod", all, changed: [], pinned: [] }), ["package.json"])
  assert.deepEqual(relatedFiles([{ path: "src/app.ts", text: 'import "./lib/theme"\nimport "./app"' }], all), ["src/lib/theme.ts"])
})

test("a reply that asks for files is told apart from an answer", () => {
  const all = ["src/a.ts", "src/b.ts"]
  assert.deepEqual(filesNeeded("NEED: `src/a.ts`, ./src/b.ts, src/none.ts", all), ["src/a.ts", "src/b.ts"])
  assert.deepEqual(filesNeeded("I need more time", all), [])
  assert.deepEqual(filesNeeded("NEED: src/a.ts\n```ts path=src/b.ts\nexport const a = 'a complete answer that is long enough'\n```", all), [])
})

test("diffs of rewritten files finish quickly, and rows skip what didn't change", () => {
  const a = Array.from({ length: 6000 }, (_, i) => `old ${i}`).join("\n")
  const b = Array.from({ length: 6000 }, (_, i) => `new ${i}`).join("\n")
  const t = Date.now()
  assert.equal(diffLines(a, b).length, 12_000)
  assert.ok(Date.now() - t < 3_000)
  const lines = Array.from({ length: 20 }, (_, i) => `l${i}`)
  const rows = diffRows(lines.join("\n"), lines.map((l) => (l === "l10" ? "changed" : l)).join("\n"), 1)
  assert.deepEqual(rows.map((r) => [r.type, r.text, r.a, r.b]), [
    ["gap", "9 unchanged lines", undefined, undefined],
    ["same", "l9", 10, 10],
    ["del", "l10", 11, undefined],
    ["add", "changed", undefined, 11],
    ["same", "l11", 12, 12],
    ["gap", "8 unchanged lines", undefined, undefined],
  ])
})
