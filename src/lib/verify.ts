// Checks the files an AI wrote before they're applied: do they parse, are they whole, and do
// their imports exist? It isn't a compiler (the browser has none), but it catches what most
// often goes wrong with generated code. Pure functions, unit tested.
//
// It brings a full JavaScript and TypeScript parser, so load it only when there's code to check.
import { parse } from "@babel/parser"
import { cssLanguage } from "@codemirror/lang-css"
import { htmlLanguage } from "@codemirror/lang-html"
import { pythonLanguage } from "@codemirror/lang-python"
import type { FileChange } from "./changes.ts"
import { importsOf, lineAt } from "./codecontext.ts"

export interface Problem {
  path: string
  line?: number
  message: string
  /** Worth a look, but not something to send back for fixing. */
  warning?: boolean
}

export interface RepoView {
  /** The file as it is now, if it's known. */
  before(path: string): string | undefined
  /** Every path in the repo; undefined when the list isn't complete. */
  paths?: Set<string>
}

const PARSERS: Record<string, { parser: { parse(text: string): { iterate(o: { enter(n: { type: { isError: boolean }; from: number }): void }): void } } }> = {
  css: cssLanguage,
  html: htmlLanguage,
  htm: htmlLanguage,
  py: pythonLanguage,
}
const extension = (path: string) => path.split("/").pop()!.match(/\.([^.]+)$/)?.[1].toLowerCase() ?? ""

/** JavaScript and TypeScript, with the parser's own message. */
function script(text: string, ext: string): { at: number; message: string } | undefined {
  const typescript = /^m?tsx?$|^cts$/.test(ext)
  try {
    parse(text, {
      sourceType: "unambiguous",
      allowReturnOutsideFunction: true,
      allowAwaitOutsideFunction: true,
      allowImportExportEverywhere: true,
      allowUndeclaredExports: true,
      plugins: [...(typescript ? (["typescript"] as const) : []), ...(ext === "ts" || ext === "mts" || ext === "cts" ? [] : (["jsx"] as const)), "decorators", "explicitResourceManagement"],
    })
    return undefined
  } catch (e) {
    const { message, pos } = e as Error & { pos?: number }
    return { at: pos ?? 0, message: message.replace(/\s*\(\d+:\d+\)$/, "").replace(/\.$/, "") }
  }
}

/** Where a file first stops making sense, or undefined if it all parses. */
function firstError(text: string, ext: string): number | undefined {
  const language = PARSERS[ext]
  if (!language) return undefined
  let at: number | undefined
  language.parser.parse(text).iterate({
    enter(n) {
      if (at === undefined && n.type.isError) at = n.from
    },
  })
  return at
}

/** JSON as config files write it: comments and trailing commas allowed. */
const relaxed = (text: string) =>
  text.replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (_, s) => s ?? "").replace(/("(?:\\.|[^"\\])*")|,(\s*[}\]])/g, (_, s, end) => s ?? end)

function syntax(path: string, text: string): Problem | undefined {
  const ext = extension(path)
  if (ext === "json" || ext === "webmanifest") {
    const config = /(^|\/)(tsconfig|jsconfig|\.eslintrc|devcontainer)[^/]*\.json$|\.vscode\//.test(path)
    try {
      JSON.parse(config ? relaxed(text) : text)
      return undefined
    } catch (e) {
      const at = (e as Error).message.match(/position (\d+)/)?.[1]
      return { path, line: at ? lineAt(text, Number(at)) : undefined, message: `isn't valid JSON (${(e as Error).message})` }
    }
  }
  if (/^([mc]?[jt]s|[jt]sx)$/.test(ext)) {
    const bad = script(text, ext)
    return bad && { path, line: lineAt(text, bad.at), message: `has a syntax error: ${bad.message}` }
  }
  const at = firstError(text, ext)
  if (at === undefined) return undefined
  const line = lineAt(text, at)
  const shown = text.split("\n")[line - 1]?.trim().slice(0, 80)
  return { path, line, message: `has a syntax error${shown ? ` near \`${shown}\`` : at >= text.trimEnd().length ? " at the end (it looks cut off)" : ""}` }
}

// "// ... rest of the code", "/* existing styles unchanged */", "# (previous code here)"
const ELISION =
  /^\s*(?:\/\/|#|\/\*+|<!--|\{\s*\/\*)\s*(?:(?:\.\.\.|…)\s*.*\b(?:rest|existing|remaining|previous|unchanged|same|other|code|content)\b|\(?(?:the )?(?:rest of|remaining|existing|previous|unchanged|other existing)\b.*\b(?:code|file|contents?|imports|functions?|methods?|styles|components?|logic|unchanged|remains?|stays?|here|as before|above|below|same)\b).*$/i

/** The first line that stands in for code the AI left out. */
export function elidedLine(text: string, before?: string) {
  const old = new Set(before?.split("\n").map((l) => l.trim()))
  const i = text.split("\n").findIndex((l) => ELISION.test(l) && !old.has(l.trim()))
  return i < 0 ? undefined : i + 1
}

/** Everything found wrong with a set of changed files, looked at together. */
export function checkFiles(files: FileChange[], repo: RepoView): Problem[] {
  const problems: Problem[] = []
  const paths = repo.paths && new Set([...repo.paths, ...files.map((f) => f.path)])
  for (const f of files) {
    const before = repo.before(f.path)
    const elided = elidedLine(f.content, before)
    if (elided) {
      problems.push({ path: f.path, line: elided, message: "leaves code out with a comment instead of including the whole file" })
      continue
    }
    const bad = syntax(f.path, f.content)
    // A file this check couldn't read before isn't held against the change.
    if (bad && !(before !== undefined && syntax(f.path, before))) problems.push(bad)
    if (paths) {
      const old = new Set(before === undefined ? [] : importsOf(f.path, before, paths).missing.map((m) => m.spec))
      for (const m of importsOf(f.path, f.content, paths).missing) if (!old.has(m.spec)) problems.push({ path: f.path, line: m.line, message: `imports \`${m.spec}\`, which doesn't exist` })
    }
    const lines = before?.split("\n").length ?? 0
    if (lines > 60 && f.content.split("\n").length < lines * 0.4) problems.push({ path: f.path, message: `is much shorter than before (${lines} lines to ${f.content.split("\n").length}): check nothing was lost`, warning: true })
  }
  return problems
}

export const describeProblem = (p: Problem) => `${p.path}${p.line ? `:${p.line}` : ""} ${p.message}`
