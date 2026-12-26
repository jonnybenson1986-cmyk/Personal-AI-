// Trying out the code in an answer before the user relies on it. When the AI didn't run its code
// itself, the app does, which costs nothing; only a real fault goes back to be put right.
// Deciding what's worth running, and which failures mean anything. Pure, unit tested.
import type { Language, Outcome } from "./sandbox/report.ts"

const LANGUAGES: Record<string, Language> = { python: "python", py: "python", python3: "python", javascript: "javascript", js: "javascript", mjs: "javascript", node: "javascript", typescript: "typescript", ts: "typescript", html: "html" }
export const languageFor = (name: string): Language | undefined => LANGUAGES[name.toLowerCase()]

export interface Block {
  language: Language
  code: string
}

/** Shorter than this is an example of something, not a program. */
const PROGRAM_LINES = 8

/** Things a program does that a sealed sandbox can't let it. */
const NEEDS_MORE: Partial<Record<Language, RegExp>> = {
  python: /\b(input\s*\(|import (tkinter|turtle|pygame|flask|fastapi|django|streamlit|torch|tensorflow|serial|RPi|psycopg2|mysql)|from (flask|fastapi|django|tkinter|streamlit|torch|tensorflow)\b|requests\.|urllib\.request|httpx\.|socket\.|subprocess\.|os\.environ|getenv)/,
  javascript: /\b(document|window|navigator|localStorage)\s*[.[]|\bfetch\s*\(|\.listen\s*\(|process\.env\b|<\/?[A-Z]\w*|\brequire\(["'](express|http|https|net|child_process|discord\.js)["']\)|from ["'](express|https?|net|child_process|react|vue|next|discord\.js)\b/,
}
NEEDS_MORE.typescript = NEEDS_MORE.javascript

/** The one program in an answer that can be run as it stands, if there is one. */
export function programIn(answer: string): Block | undefined {
  const blocks = [...answer.matchAll(/^(`{3,}|~{3,})[ \t]*([\w+#.-]*)([^\n]*)\n([\s\S]*?)^\1[ \t]*$/gm)].flatMap(([, , name, , code]) => {
    const language = languageFor(name)
    return language ? [{ language, code: code.replace(/\n$/, "") }] : []
  })
  const whole = blocks.filter((b) => (b.language === "html" ? /<!doctype html|<html[\s>]/i.test(b.code) : b.code.split("\n").filter((l) => l.trim()).length >= PROGRAM_LINES))
  // Several are parts of something, or choices: run by themselves they'd fail for that alone.
  if (whole.length !== 1 || NEEDS_MORE[whole[0].language]?.test(whole[0].code)) return undefined
  return whole[0]
}

/** Failures that come from the sandbox being a sandbox, or from a part being missing, rather than from a mistake. */
const NOT_ITS_FAULT = /in this sandbox|no internet|couldn't be loaded here|can't be used here|isn't available here|asked for typed input|ModuleNotFoundError|FileNotFoundError|ENOENT|went to another address|files that aren't there/i

/** Whether a run shows a mistake worth sending back. */
export function isFault(o: Outcome): boolean {
  if (o.ok || o.broke || o.late) return false
  return !NOT_ITS_FAULT.test(o.output.map((p) => p.text).join(""))
}

/** Said to the model when the code in its answer turned out not to work. */
export const fixIt = (report: string) => `The code in your answer was just run for you, and it doesn't work:\n\n${report}\n\nFind the cause and fix it (in the project's files, if that's where it is). Then give your whole answer again, with any code in it corrected, as if for the first time: don't mention this message.`
