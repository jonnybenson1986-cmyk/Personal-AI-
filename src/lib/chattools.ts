// The tools Chat offers the model, and which ones suit a message. Reading a page and
// calculating work anywhere (toolloop.ts); the rest run on this device (toolrun.ts), so files,
// repos and past chats stay here until the model asks for a particular one. Pure, unit tested.
import { CALCULATE, READ_WEB_PAGE, type ToolSpec, toolSpec, WEB_SEARCH } from "../../netlify/shared/toolloop.ts"
import type { Conversation } from "./types"

const text = (description: string) => ({ type: "string" as const, description })

const DEVICE: Record<string, ToolSpec> = Object.fromEntries(
  [
    toolSpec("search_wikipedia", "Searches Wikipedia and returns the opening of the best few articles, with their addresses. For checking facts.", { query: text("What to look up, in a few words") }, ["query"]),
    toolSpec("check_package", "The latest version of a software package, straight from its registry. Check before you name a version or write an install command.", { name: text("The package's exact name, e.g. react or @netlify/blobs"), registry: { type: "string", enum: ["npm", "pypi"] } }, ["name", "registry"]),
    toolSpec("convert_currency", "Converts money at the latest daily rate from central banks, and gives the rate and its date.", { amount: { type: "number" }, from: text("Three-letter code, e.g. GBP"), to: text("Three-letter code, e.g. USD") }, ["amount", "from", "to"]),
    toolSpec("get_weather", "The weather now and for the next few days somewhere.", { place: text("Town or city, with the country if it could be mistaken") }, ["place"]),
    toolSpec("search_past_chats", "Searches the user's other conversations in this app and returns what was said.", { query: text("Words likely to have been used") }, ["query"]),
    toolSpec("remember", "Keeps a short fact about the user for future chats, such as a preference, a decision or what they're working on.", { note: text("One sentence that will make sense on its own later") }, ["note"]),
    toolSpec("save_file", "Saves a text file to the user's Cowork files, where they can open and download it. Never replaces a file: a name that's taken gets a number.", { path: text("A file name with its extension, e.g. packing-list.md"), content: text("The whole file") }, ["path", "content"]),
    toolSpec("list_files", "Lists the user's Cowork files.", {}, []),
    toolSpec("read_file", "Opens one of the user's Cowork files. Long files come in parts.", { path: text("The file's name, as listed"), from: { type: "integer", description: "Character to start from (0 for the beginning)" } }, ["path"]),
    toolSpec("list_repo_files", "Lists files in the connected GitHub repo.", { filter: text("Only paths containing this, e.g. src/ or .css") }, []),
    toolSpec("read_repo_file", "Opens a file from the connected GitHub repo. Long files come in parts.", { path: text("Path from the repository root"), from: { type: "integer", description: "Character to start from" } }, ["path"]),
    toolSpec("read_attachment", "Reads on in an attached file that was too long to include whole.", { name: text("The file's name"), from: { type: "integer", description: "Character to start from" } }, ["name"]),
  ].map((t) => [t.function.name, t]),
)

const PROJECT: ToolSpec[] = [
  toolSpec(
    "write_files",
    "Writes files into this chat's project: new ones, or whole replacements for ones that are there. They're checked for syntax errors and missing imports, and the user can preview the project, download it as a ZIP and see every change.",
    {
      files: { type: "array", items: { type: "object", properties: { path: text("From the project's root, e.g. src/app.js"), content: text("The whole file, never a part of it") }, required: ["path", "content"] } },
      remove: { type: "array", items: { type: "string" }, description: "Files to delete" },
    },
    ["files"],
  ),
  toolSpec("edit_file", "Changes one part of a file in the project, leaving the rest. For anything but a small change, write the whole file with write_files.", { path: text("The file"), find: text("The exact lines to replace, copied from the file, enough of them to appear only once"), replace: text("What to put there instead"), all: { type: "boolean", description: "Replace every place it appears" } }, ["path", "find", "replace"]),
  toolSpec("read_project_file", "Opens a file of the project as it is now. Long files come in parts.", { path: text("The file"), from: { type: "integer", description: "Character to start from" } }, ["path"]),
]

/** Runs on the device, in the sandbox (sandbox/run.ts). */
export const RUN_CODE = toolSpec(
  "run_code",
  "Runs a program in a sealed sandbox and returns what it printed, its errors and the files it made. Use it to test code before you give it, to work through data, and to draw charts. Python 3.14 has its standard library, numpy, pandas, scipy, matplotlib, scikit-learn, sympy, Pillow, openpyxl and pure-Python packages from PyPI. JavaScript and TypeScript can import npm packages that work in a browser, and Node's fs, path, assert and test. html opens a whole page and reports its errors and text. The project's files, and files the user attached, are in the working folder. There's no internet, keyboard or server in it. The user sees any charts and files it makes.",
  {
    language: { type: "string", enum: ["python", "javascript", "typescript", "html"] },
    code: text("The whole program, or the whole page. Leave it out to run a file of the project"),
    path: text("The project's file to run, instead of code"),
    files: { type: "array", description: "Other files it needs", items: { type: "object", properties: { path: text("Such as utils.py or style.css"), content: text("The whole file") }, required: ["path", "content"] } },
    test: text("For html: JavaScript to run in the page once it's open, such as clicking a button. What it returns is reported"),
    input: text("What to give input(), one answer to a line"),
  },
  ["language"],
)

/** Shows the user a draft and waits for them (email.ts). It has no way to send one. */
export const DRAFT_EMAIL = toolSpec(
  "draft_email",
  "Shows the user an email to check. Nothing is sent by this: they can change it, send it, or decide not to, and you're told what they did. Call it when they want something sent by email, instead of writing the email in your answer.",
  {
    to: { type: "array", items: { type: "string" }, description: "Addresses the user gave. Leave it empty if they haven't given one; never guess" },
    cc: { type: "array", items: { type: "string" } },
    subject: text("A short, specific subject"),
    body: text("The whole message in plain text (no Markdown), ready to send"),
  },
  ["to", "subject", "body"],
)

export interface ToolSetting {
  /** Small talk and rewording need nothing. */
  smallTalk: boolean
  lookups: boolean
  memory: boolean
  /** The user let this chat open their Cowork files, and there are some. */
  cowork: boolean
  repo: boolean
  /** Some attached files were cut to fit. */
  cut: boolean
  otherChats: boolean
  /** OpenRouter's own search is on, so ours would only repeat it. */
  paidSearch?: boolean
  /** The question is about software. */
  coding?: boolean
  /** The question is about something whose version matters. */
  versions?: boolean
  /** There's a project in this chat already. */
  project?: boolean
  /** They want something emailed. */
  mailing?: boolean
  /** Something in it could be worked out by a program: it's about code or data, or there's a file. */
  running?: boolean
  /** Two models are answering side by side: neither should save things, or it'd happen twice. */
  comparing: boolean
}

/** The names of the tools for a message. */
export function toolNames(s: ToolSetting): string[] {
  if (s.smallTalk || !s.lookups) return s.cut ? ["read_attachment"] : []
  return [
    "calculate",
    ...(s.paidSearch ? [] : ["web_search"]),
    "read_web_page",
    "search_wikipedia",
    ...(s.coding || s.versions ? ["check_package"] : []),
    ...(s.coding || s.project ? ["write_files", "edit_file", "read_project_file"] : []),
    ...(s.running || s.project ? ["run_code"] : []),
    "convert_currency",
    "get_weather",
    ...(s.memory && s.otherChats ? ["search_past_chats"] : []),
    ...(s.memory && !s.comparing ? ["remember"] : []),
    ...(!s.comparing ? ["save_file"] : []),
    ...(s.mailing && !s.comparing ? ["draft_email"] : []),
    ...(s.cowork ? ["list_files", "read_file"] : []),
    ...(s.repo ? ["list_repo_files", "read_repo_file"] : []),
    ...(s.cut ? ["read_attachment"] : []),
  ]
}

export const toolSpecs = (names: string[]): ToolSpec[] => names.flatMap((n) => (n === "calculate" ? CALCULATE : n === "read_web_page" ? READ_WEB_PAGE : n === "web_search" ? WEB_SEARCH : n === "run_code" ? RUN_CODE : n === "draft_email" ? DRAFT_EMAIL : (DEVICE[n] ?? PROJECT.find((t) => t.function.name === n) ?? [])))

const COMMON = new Set("the and for are was were you your with that this from have has what when where which about would could should there their they them then than into just like some more also been will can did does how why who our out not but all any".split(" "))
const words = (t: string) => (t.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []).filter((w) => !COMMON.has(w))

/** What was said in other chats about something, best matches first. */
export function searchChats(chats: Conversation[], query: string, except?: string, most = 5) {
  const wanted = [...new Set(words(query))]
  if (!wanted.length) return []
  const hits: { title: string; at: number; asked: string; answered: string; score: number }[] = []
  for (const c of chats) {
    if (c.id === except) continue
    for (const t of c.turns) {
      const reply = t.replies.find((r) => r.text)?.text ?? ""
      const have = new Set(words(`${c.title} ${t.text} ${reply}`))
      const asked = new Set(words(t.text))
      // A word in the question counts for more than one somewhere in a long answer.
      const score = wanted.reduce((n, w) => n + (asked.has(w) ? 2 : have.has(w) ? 1 : 0), 0)
      if (score >= Math.min(2, wanted.length)) hits.push({ title: c.title, at: t.createdAt, asked: t.text, answered: reply, score })
    }
  }
  return hits.sort((a, b) => b.score - a.score || b.at - a.at).slice(0, most)
}

/** The part of a text around the words looked for, rather than always its start. */
export function excerpt(t: string, query: string, size = 700) {
  const clean = t.replace(/\s+/g, " ").trim()
  if (clean.length <= size) return clean
  const low = clean.toLowerCase()
  const at = Math.min(...words(query).map((w) => low.indexOf(w)).filter((i) => i >= 0), clean.length)
  const from = Math.max(0, Math.min(at === clean.length ? 0 : at - 150, clean.length - size))
  return `${from ? "…" : ""}${clean.slice(from, from + size)}${from + size < clean.length ? "…" : ""}`
}
