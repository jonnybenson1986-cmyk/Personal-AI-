import type { Source } from "../../netlify/shared/toolloop.ts"
import type { EmailDraft } from "./email"
import type { FileEdit } from "./project"
import type { RunRecord } from "./sandbox/report"
import type { Specialist } from "./specialists"

export interface ModelRef {
  id: string
}

export interface ModelInfo extends ModelRef {
  label: string
  hint?: string
  /** Accepts images in messages. */
  vision?: boolean
  /** Context window in tokens, when the provider says. */
  context?: number
  /** Billed per message (only offered with the user's own OpenRouter key). */
  paid?: boolean
  /** Dollars per million tokens written. */
  price?: number
  /** Can use tools; undefined when the list doesn't say. */
  tools?: boolean
  /** Can think before answering, and the levels it can be asked for. */
  reasons?: boolean
  efforts?: string[]
  /** Always thinks: it can't be told not to. */
  mustReason?: boolean
  /** Average benchmark score (higher is better). */
  score?: number
  /** The date it's being withdrawn. */
  expires?: string
  /** How often it worked in the last half hour, 0 to 100. Only known for free models. */
  up?: number
}

export interface Attachment {
  id: string
  name: string
  mediaType: string
  /** Base64 without the data: prefix. */
  data: string
}

export type ReplyStatus = "streaming" | "done" | "stopped" | "error"

export interface Reply {
  id: string
  model: ModelRef
  /** The model that actually answered, when a router such as openrouter/free picked one. */
  servedBy?: string
  text: string
  thinking: string
  status: ReplyStatus
  error?: string
  /** The server job generating this reply, so it can be picked up again after the app closes. */
  job?: string
  /** How it's being answered, kept while it runs so it can carry on after the app closes. */
  route?: Route
  progress?: ReplyProgress
  /** The Agency's specialist who took it on, if one did. */
  specialist?: Specialist
  /** What it's doing right now: "Reading example.com". */
  doing?: string[]
  /** What the assistant did on the way: "Read example.com", "Calculated". */
  activity?: string[]
  /** Pages the answer drew on. */
  sources?: Source[]
  /** Code it ran, what that printed, and the files it made. */
  runs?: RunRecord[]
  /** Emails it drafted, and what the user did with them. */
  emails?: EmailDraft[]
  /** Files it wrote for the chat's project (project.ts). */
  files?: FileEdit[]
  /** The answer is written and being looked over. */
  checking?: boolean
  /** Set once this reply's file changes were pushed to GitHub. */
  pushed?: { commitUrl: string; branchUrl: string; branch: string; pullRequestUrl?: string }
  createdAt: number
}

/** How far a reply has got, kept while it runs so it can go on from here if the app closes. */
export interface ReplyProgress {
  /** Lookups so far, to go back to the model with the next part. */
  trail: unknown[]
  /** Steps shown from before the part being worked on. */
  activity: string[]
  sources: Source[]
  runs?: RunRecord[]
  /** Lookups asked for but not made yet, and how many times they've been started. */
  handover?: { calls: { id: string; name: string; args: string }[]; messages: unknown[]; tries?: number }
  /** How many times code in the answer has been sent back to be fixed. */
  fixes?: number
}

/** Decisions made about a message before it's answered. */
export interface Route {
  level: "quick" | "normal" | "deep"
  /** First choice first. */
  models: string[]
  effort?: string
  tools: string[]
  check: boolean
  long?: boolean
  first?: string
  search: boolean
}

export interface RepoTarget {
  owner: string
  repo: string
  /** Branch the files were read from. */
  ref?: string
}

export interface Turn {
  id: string
  /** The GitHub repo this message is about; the AI is asked to give pushable files. */
  repo?: RepoTarget
  /** AI tool from the + menu, e.g. "summarize". */
  tool?: string
  text: string
  attachments: Attachment[]
  /** The links in the text have been read and attached (see routing.ts). */
  linksRead?: boolean
  replies: Reply[]
  createdAt: number
}

export interface Conversation {
  id: string
  title: string
  /** The user's own instructions, fixed when the chat starts. */
  system: string
  /** An agent's brief, for a chat with one from the Agents screen. */
  persona?: string
  /** Who the user chose to answer in this chat: a slug, or "nobody". Picked for each question when unset. */
  specialist?: Specialist
  /** The assistant may open the user's Cowork files in this chat. */
  cowork?: boolean
  /** One model for a normal chat, two for side-by-side compare. */
  models: ModelRef[]
  /** The GitHub repo connected to this chat, if any. */
  repo?: RepoTarget
  turns: Turn[]
  /** The oldest turns condensed, once the chat no longer fits a model's context window. */
  summary?: { text: string; through: string }
  createdAt: number
  updatedAt: number
}


export interface Settings {
  /** This device's pass for paid models on the site's own key, from the owner's passcode. */
  sitePass?: string
  /** The user's OpenRouter key. Stored on this device only. */
  openrouterKey: string
  /** Optional GitHub token for private repos. Stored on this device only. */
  githubToken: string
  /** Repos added recently, newest first ("owner/repo"). */
  recentRepos: string[]
  system: string
  theme: "system" | "light" | "dark"
  /** Which design of the app the theme was last chosen under. */
  look?: number
  models: ModelRef[]
  /** Generate replies on the site's server, so they finish even if the app is closed. */
  background: boolean
  /** How hard the assistant thinks: by message, or always one way. */
  thinking?: "auto" | "quick" | "deep"
  /** Let the assistant look things up and save files (default on). */
  lookups?: boolean
  /** Let the assistant keep and use notes about the user (default on). */
  memory?: boolean
  /** Bring in the best-suited of The Agency's specialists for each request, in every area (default on). */
  specialists?: boolean
  /** Let the assistant search the web, which OpenRouter bills for (default off). */
  search?: boolean
  /** Agents plan before they start and check the result (default on). */
  agentPlan?: boolean
  /** Code AI checks its files and fixes problems it finds (default on). */
  codeAutoFix?: boolean
  /** The media model last used for each kind of work. */
  media?: { image?: string; edit?: string; video?: string; voice?: string; listen?: string }
}

export interface StreamEvents {
  text(delta: string): void
  thinking(delta: string): void
  servedBy(model: string): void
  /** The text so far is being replaced: clear it. */
  restart?(): void
  /** What's been done on the way to the answer, whole each time. */
  steps?(s: Steps): void
}

export interface Steps {
  doing?: string[]
  activity?: string[]
  sources?: Source[]
  runs?: RunRecord[]
  checking?: boolean
}

export interface StreamResult {
  /** Set when the reply ended early; shown under it. */
  notice?: string
}
