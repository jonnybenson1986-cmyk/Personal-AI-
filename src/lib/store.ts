import { createStore, produce, reconcile } from "solid-js/store"
import { createSignal } from "solid-js"
import { del, get, set } from "idb-keyval"
import { estimateTokens, fitMessages, type HistorySummary, inputBudget, isImage, pickReply, summaryCovers, summaryRequest } from "./history"
import { toolNames } from "./chattools"
import { notesFor } from "./memory"
import { DEFAULT_SELECTION } from "./models"
import { systemPrompt } from "./prompt"
import { canUseTools, chooseModels, errorMessage, isAbort, listReady, paidModels, reply as ask, resumeChat, streamChat, windowOf } from "./providers"
import { type EmailDraft, newDraft } from "./email"
import { apply, type FileEdit, firstPage, projectAfter, projectForPrompt, stateOf, together } from "./project"
import { specialistFor } from "./roster"
import { siteSearch } from "./route"
import { aboutCode, aboutEmail, mustSearch, triage } from "./router"
import { hasImages, linksToRead, pageSource } from "./routing"
import { readPage } from "./web"
import type { Effort } from "../../netlify/shared/caller.ts"
import { addressesIn } from "../../netlify/shared/email.ts"
import { usedSources } from "../../netlify/shared/toolloop.ts"
import type { Specialist } from "./specialists"
import type { Attachment, Conversation, ModelRef, RepoTarget, Reply, Route, Settings, StreamEvents, Turn } from "./types"

const SETTINGS_KEY = "personal-ai:settings"
const INDEX_KEY = "conversations"
const convKey = (id: string) => `conversation:${id}`

export const uid = () => crypto.randomUUID()

const defaults: Settings = {
  openrouterKey: "",
  githubToken: "",
  recentRepos: [],
  system: "",
  theme: "light",
  look: 2,
  models: DEFAULT_SELECTION,
  background: true,
}

function loadSettings(): Settings {
  try {
    const kept = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}") as Partial<Settings>
    const stored = { ...defaults, ...kept } as Settings
    // Model choices saved before the switch to OpenRouter (bare ids like "claude-opus-5-5") no longer exist.
    // Settings from before OmniRoute was removed: its fields go, and its model names
    // (bare ids like "auto") aren't OpenRouter's, so those chats start on Auto (free).
    const old = stored as Settings & Record<string, unknown>
    const gone = ["provider", "omnirouteUrl", "omnirouteKey", "gateway"].filter((field) => field in old)
    for (const field of gone) delete old[field]
    if (!Array.isArray(stored.models) || !stored.models.length || !stored.models.every((m) => m?.id?.includes("/"))) stored.models = DEFAULT_SELECTION
    // The app is designed light first now. "System" was the setting nobody had chosen, so it moves
    // over once; choosing it (or Dark) from here on is kept.
    const restyled = kept.look !== 2
    if (restyled) {
      if (stored.theme === "system") stored.theme = "light"
      stored.look = 2
    }
    // Saved straight away, so an old gateway key doesn't stay on the device.
    if (gone.length || restyled) localStorage.setItem(SETTINGS_KEY, JSON.stringify(stored))
    return stored
  } catch {
    return defaults
  }
}

export const [settings, setSettingsStore] = createStore<Settings>(loadSettings())

export function updateSettings(patch: Partial<Settings>) {
  setSettingsStore(patch)
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings))
  } catch {
    // Storage may be unavailable (private mode); settings then last for this session.
  }
}

// Conversations live in IndexedDB: attachments make them too large for localStorage.
export const [conversations, setConversations] = createStore<Conversation[]>([])
export const [activeId, setActiveId] = createSignal<string | undefined>()
export const [loaded, setLoaded] = createSignal(false)

export async function loadConversations() {
  const ids = ((await get<string[]>(INDEX_KEY)) ?? []) as string[]
  const list = (await Promise.all(ids.map((id) => get<Conversation>(convKey(id))))).filter(Boolean) as Conversation[]
  // A reply that was streaming in the app when it closed can't resume; one running on the server can.
  const resumable: [string, string, string, string | undefined][] = []
  for (const c of list)
    for (const t of c.turns)
      for (const r of t.replies) {
        if (r.status !== "streaming") continue
        r.checking = undefined
        r.doing = undefined
        // One between lookups has no job, but everything it needs to go on.
        if (r.job || (r.route && r.progress)) resumable.push([c.id, t.id, r.id, r.job])
        else Object.assign(r, { status: r.text ? "stopped" : "error", error: r.text ? undefined : "Interrupted" })
      }
  setConversations(list.sort((a, b) => b.updatedAt - a.updatedAt))
  setLoaded(true)
  for (const [convId, turnId, replyId, job] of resumable) void resumeOne(convId, turnId, replyId, job)
}

const pending = new Map<string, number>()
function persist(id: string) {
  // Streaming updates many times a second; write at most a few times a second.
  if (pending.has(id)) return
  pending.set(id, window.setTimeout(() => save(id), 400))
}

function save(id: string) {
  clearTimeout(pending.get(id))
  pending.delete(id)
  const conv = conversations.find((c) => c.id === id)
  return conv ? set(convKey(id), JSON.parse(JSON.stringify(conv))) : Promise.resolve()
}

// Write anything still waiting when the app is hidden or closed.
addEventListener("pagehide", () => [...pending.keys()].forEach((id) => void save(id)))
document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && [...pending.keys()].forEach((id) => void save(id)))

function persistIndex() {
  void set(INDEX_KEY, conversations.map((c) => c.id))
}

function mutate(id: string, fn: (c: Conversation) => void) {
  setConversations(
    (c) => c.id === id,
    produce((c) => {
      fn(c)
      c.updatedAt = Date.now()
    }),
  )
  persist(id)
}

export const activeConversation = () => conversations.find((c) => c.id === activeId())

/** An agent the next new chat talks to: its brief becomes the chat's system prompt. */
export const [chatPersona, setChatPersona] = createSignal<{ name: string; system: string }>()

export function newChat() {
  setActiveId(undefined)
  setChatPersona(undefined)
}

/** Opens a new chat with an agent from the Agents screen. */
export function chatWith(name: string, system: string) {
  setActiveId(undefined)
  setChatPersona({ name, system })
}

export async function deleteConversation(id: string) {
  controllers.get(id)?.forEach((c) => c.abort())
  setConversations(reconcile(conversations.filter((c) => c.id !== id)))
  if (activeId() === id) setActiveId(undefined)
  persistIndex()
  await del(convKey(id))
}

export function renameConversation(id: string, title: string) {
  mutate(id, (c) => {
    c.title = title.trim() || c.title
  })
}

export async function clearAll() {
  for (const c of [...conversations]) await deleteConversation(c.id)
}

// Abort controllers for in-flight replies, per conversation.
const controllers = new Map<string, Set<AbortController>>()
export const isStreaming = (id: string | undefined) =>
  !!conversations.find((c) => c.id === id)?.turns.some((t) => t.replies.some((r) => r.status === "streaming"))

export function stop(id: string) {
  controllers.get(id)?.forEach((c) => c.abort())
}

function titleFrom(text: string, attachments: Attachment[]) {
  const line = text.trim().split("\n")[0] || attachments.find((a) => !a.name.endsWith("(file list)"))?.name || attachments[0]?.name || "New chat"
  return line.length > 48 ? line.slice(0, 47).trimEnd() + "…" : line
}

/** Sends a message: starts a chat if needed, then streams one reply per selected model. */
export function send(text: string, attachments: Attachment[], tool?: string, repo?: RepoTarget, cowork?: boolean, specialist?: Specialist) {
  let id = activeId()
  if (!id) {
    const now = Date.now()
    const persona = chatPersona()
    setChatPersona(undefined)
    const conv: Conversation = {
      id: uid(),
      title: persona ? `${persona.name}: ${titleFrom(text, attachments)}` : titleFrom(text, attachments),
      system: settings.system.trim(),
      ...(persona ? { persona: persona.system } : {}),
      models: settings.models.map((m) => ({ ...m })),
      turns: [],
      createdAt: now,
      updatedAt: now,
    }
    setConversations((list) => [conv, ...list])
    setActiveId(conv.id)
    persistIndex()
    id = conv.id
  }
  const conv = conversations.find((c) => c.id === id)!
  // A repo stays connected for the rest of the chat once added.
  const target = repo ?? conv.repo
  const turn: Turn = { id: uid(), tool, repo: target && { ...target }, text, attachments, replies: [], createdAt: Date.now() }
  mutate(id, (c) => {
    c.models = settings.models.map((m) => ({ ...m }))
    if (target) c.repo = { ...target }
    if (cowork) c.cowork = true
    if (specialist) c.specialist = specialist
    // Moving on: work that was waiting to be carried on isn't needed any more.
    for (const r of c.turns.at(-1)?.replies ?? []) r.route = r.progress = undefined
    c.turns.push(turn)
  })
  answer(id, turn.id)
}

export function markPushed(convId: string, replyId: string, pushed: NonNullable<Reply["pushed"]>) {
  mutate(convId, (c) => {
    for (const t of c.turns) for (const r of t.replies) if (r.id === replyId) r.pushed = pushed
  })
  // Saved straight away so the push card can't come back and push twice.
  return save(convId)
}

/** Lets the assistant open the user's Cowork files in this chat, or stops it. */
export function setCoworkAccess(convId: string, on: boolean) {
  mutate(convId, (c) => {
    c.cowork = on || undefined
  })
}

/** Sets who answers in this chat: somebody in particular, nobody, or whoever suits each question. */
export function setSpecialist(convId: string, who: Specialist | undefined) {
  mutate(convId, (c) => {
    c.specialist = who
  })
}

/** Stops later messages in this chat being about the connected repo. */
export function disconnectRepo(convId: string) {
  mutate(convId, (c) => {
    c.repo = undefined
  })
}

/** Edits a past message: later turns are dropped and the message is answered again. */
export function editAndResend(convId: string, turnId: string, text: string) {
  stop(convId)
  mutate(convId, (c) => {
    const index = c.turns.findIndex((t) => t.id === turnId)
    if (index < 0) return
    c.turns[index].text = text
    c.turns[index].linksRead = undefined
    c.turns[index].replies = []
    c.turns.splice(index + 1)
  })
  answer(convId, turnId)
}

/** Regenerates the replies to the last message. */
export function regenerate(convId: string) {
  const conv = conversations.find((c) => c.id === convId)
  const last = conv?.turns[conv.turns.length - 1]
  if (!conv || !last) return
  stop(convId)
  mutate(convId, (c) => {
    c.models = settings.models.map((m) => ({ ...m }))
    c.turns[c.turns.length - 1].replies = []
  })
  answer(convId, last.id)
}

function answer(convId: string, turnId: string) {
  const conv = conversations.find((c) => c.id === convId)!
  for (const model of conv.models) void streamOne(convId, turnId, model)
}

function track(convId: string) {
  const controller = new AbortController()
  if (!controllers.has(convId)) controllers.set(convId, new Set())
  controllers.get(convId)!.add(controller)
  return { controller, done: () => controllers.get(convId)?.delete(controller) }
}

const replyUpdater = (convId: string, turnId: string, replyId: string) => (fn: (r: Reply) => void) =>
  mutate(convId, (c) => {
    const r = c.turns.find((t) => t.id === turnId)?.replies.find((x) => x.id === replyId)
    if (r) fn(r)
  })

function addReply(convId: string, turnId: string, reply: Reply) {
  mutate(convId, (c) => c.turns.find((t) => t.id === turnId)?.replies.push(reply))
  return replyUpdater(convId, turnId, reply.id)
}

const replyEvents = (update: (fn: (r: Reply) => void) => void): StreamEvents => ({
  text: (d) => update((r) => (r.text += d)),
  thinking: (d) => update((r) => (r.thinking += d)),
  servedBy: (m) => update((r) => (r.servedBy = m)),
  restart: () => update((r) => (r.text = "")),
  steps: ({ doing, activity, sources, runs, checking }) =>
    update((r) => {
      if ((doing ?? []).join() !== (r.doing ?? []).join()) r.doing = doing?.length ? [...doing] : undefined
      // Sent with every update; only changes are worth drawing.
      if (activity && activity.length !== r.activity?.length) r.activity = [...activity]
      if (sources && sources.length !== r.sources?.length) r.sources = sources.map((s) => ({ ...s }))
      if (runs && runs.length !== r.runs?.length) r.runs = [...runs]
      if (!!r.checking !== !!checking) r.checking = checking || undefined
    }),
})

async function settle(run: Promise<{ notice?: string }>, update: (fn: (r: Reply) => void) => void, done: () => void) {
  // What was only needed while it ran.
  const over = (r: Reply) => {
    r.job = undefined
    r.route = undefined
    r.progress = undefined
    r.checking = undefined
    r.doing = undefined
  }
  try {
    const result = await run
    update((r) => {
      r.status = "done"
      over(r)
      if (result.notice) r.error = result.notice
    })
  } catch (error) {
    update((r) => {
      // What it had done by then is kept, so it can carry on from there.
      const { route, progress } = r
      over(r)
      if (!isAbort(error) && progress?.trail.length) Object.assign(r, { route, progress })
      if (isAbort(error)) r.status = "stopped"
      else {
        r.status = "error"
        r.error = errorMessage(error)
      }
    })
  } finally {
    done()
  }
}

/** Goes on with a reply that failed partway, from the last step it finished. */
export function carryOn(convId: string, turnId: string, replyId: string) {
  replyUpdater(convId, turnId, replyId)((r) => {
    r.status = "streaming"
    r.error = undefined
    r.text = ""
  })
  void resumeOne(convId, turnId, replyId, undefined)
}

/** Picks up a reply that kept going on the server while the app was closed. */
function resumeOne(convId: string, turnId: string, replyId: string, job: string | undefined) {
  const update = replyUpdater(convId, turnId, replyId)
  const { controller, done } = track(convId)
  const reply = conversations.find((c) => c.id === convId)?.turns.find((t) => t.id === turnId)?.replies.find((r) => r.id === replyId)
  const clear = () =>
    update((r) => {
      r.text = ""
      r.thinking = ""
    })
  // Started by an earlier version of the app: just the text to fetch.
  if (!reply?.route && job) {
    return settle(resumeChat(job, settings, replyEvents(update), controller.signal, clear), update, done)
  }
  return settle(respond(convId, turnId, replyId, controller.signal, update, job ? { job, clear } : undefined), update, done)
}

async function streamOne(convId: string, turnId: string, model: ModelRef) {
  const reply: Reply = { id: uid(), model: { ...model }, text: "", thinking: "", status: "streaming", createdAt: Date.now() }
  const update = addReply(convId, turnId, reply)
  const { controller, done } = track(convId)
  await settle(respond(convId, turnId, reply.id, controller.signal, update), update, done)
}

/** Whether the last reply ended by asking the user something. */
const askedSomething = (turn: Turn | undefined, model: ModelRef) => /\?[\s*_)"”]*$/.test((turn && pickReply(turn, model)?.text.slice(-300)) ?? "")

/** What the assistant is told and given besides the conversation itself. */
async function surroundings(conv: Conversation, current: Turn) {
  const remembers = settings.memory !== false
  const [{ agency, restoreAgency }, cowork] = await Promise.all([import("./agency"), conv.cowork ? import("./coworkspace") : undefined])
  await Promise.all([remembers ? restoreAgency() : undefined, cowork?.restoreCowork()])
  return {
    notes: remembers ? notesFor(agency.notes, current.text) : [],
    files: !!cowork?.cw.files.length,
    otherChats: conversations.length > 1,
    remembers,
  }
}

/**
 * Answers a message: works out how hard it is, what to tell the model and what it may use,
 * then has it answered. `resume` is a job already running for it.
 */
// ---- emails waiting for the user

const deciding = new Map<string, (d: EmailDraft) => void>()
const draftKey = (replyId: string, id: string) => `${replyId} ${id}`
const plain = <T,>(v: T) => JSON.parse(JSON.stringify(v)) as T

function onDraft(convId: string, replyId: string, id: string, fn: (d: EmailDraft) => void) {
  setConversations(
    (c) => c.id === convId,
    produce((c) => {
      const d = c.turns.flatMap((t) => t.replies).find((r) => r.id === replyId)?.emails?.find((e) => e.id === id)
      if (d) fn(d)
    }),
  )
}
const draftOf = (convId: string, replyId: string, id: string) => conversations.find((c) => c.id === convId)?.turns.flatMap((t) => t.replies).find((r) => r.id === replyId)?.emails?.find((e) => e.id === id)

/** Puts a draft in the reply and waits until the user has decided about it. */
function waitForDraft(convId: string, replyId: string, callId: string, fields: Record<string, unknown>, theirs: string, signal: AbortSignal): Promise<EmailDraft> {
  const known = draftOf(convId, replyId, callId)
  // Decided just before the app was closed.
  if (known && known.state !== "waiting") return Promise.resolve(plain(known))
  if (!known) {
    const draft = newDraft(callId, crypto.randomUUID(), fields, theirs)
    setConversations((c) => c.id === convId, produce((c) => {
      const r = c.turns.flatMap((t) => t.replies).find((r) => r.id === replyId)
      if (r) (r.emails ??= []).push(draft)
    }))
    void save(convId)
  }
  return new Promise((resolve, reject) => {
    const key = draftKey(replyId, callId)
    const stop = () => {
      deciding.delete(key)
      onDraft(convId, replyId, callId, (d) => (d.state = "stopped"))
      reject(signal.reason)
    }
    if (signal.aborted) return stop()
    signal.addEventListener("abort", stop, { once: true })
    deciding.set(key, (d) => {
      signal.removeEventListener("abort", stop)
      resolve(d)
    })
  })
}

let saving: ReturnType<typeof setTimeout> | undefined
/** The user is changing a draft. */
export function changeDraft(convId: string, replyId: string, id: string, fields: Partial<Pick<EmailDraft, "to" | "cc" | "subject" | "body">>) {
  onDraft(convId, replyId, id, (d) => d.state === "waiting" && Object.assign(d, fields, { edited: true }))
  clearTimeout(saving)
  saving = setTimeout(() => void save(convId), 600)
}

/** The user has decided about a draft, so the reply can go on. */
export function decideDraft(convId: string, replyId: string, id: string, outcome: Partial<EmailDraft>) {
  onDraft(convId, replyId, id, (d) => d.state === "waiting" && Object.assign(d, outcome, { at: Date.now() }))
  void save(convId)
  const key = draftKey(replyId, id)
  const d = draftOf(convId, replyId, id)
  if (d) deciding.get(key)?.(plain(d))
  deciding.delete(key)
}

/** Sends a draft the user approved. Only ever called by the button that says so. */
export async function sendDraft(convId: string, replyId: string, id: string) {
  const d = draftOf(convId, replyId, id)
  if (!d || d.state !== "waiting") return
  const res = await fetch("/.netlify/functions/send-email", {
    method: "POST",
    headers: { "content-type": "application/json", ...(settings.sitePass ? { "x-site-pass": settings.sitePass } : {}) },
    body: JSON.stringify({ id: d.sendId, to: addressesIn(d.to), cc: addressesIn(d.cc), subject: d.subject, body: d.body }),
  }).catch(() => undefined)
  const body = (await res?.json().catch(() => undefined)) as { sent?: boolean; error?: { message?: string } } | undefined
  if (!res?.ok || !body?.sent) throw new Error(body?.error?.message ?? "It couldn't be sent: the site didn't answer. Check the connection and your Sent folder, then try again.")
  decideDraft(convId, replyId, id, { state: "sent" })
}

async function respond(convId: string, turnId: string, replyId: string, signal: AbortSignal, update: (fn: (r: Reply) => void) => void, resume?: { job: string; clear(): void }) {
  const snapshot = JSON.parse(JSON.stringify(conversations.find((c) => c.id === convId))) as Conversation
  const index = snapshot.turns.findIndex((t) => t.id === turnId)
  const history = snapshot.turns.slice(0, index)
  const current = snapshot.turns[index]
  const saved = current.replies.find((r) => r.id === replyId)!
  const { model } = saved

  // Links in the message are read for it first, so the AI answers from the page itself.
  const [unread] = await Promise.all([readLinks(convId, current, signal), listReady()])
  const comparing = snapshot.models.length > 1
  const judged = triage({ text: current.text, fileChars: current.attachments.reduce((n, a) => n + (a.mediaType.startsWith("image/") ? 0 : a.data.length * 0.75), 0), repo: !!current.repo, tool: current.tool, answering: askedSomething(history.at(-1), model) })
  // "Thanks!" needs no thought, whatever the Thinking control says.
  const chatter = judged.smallTalk && !current.tool
  const level = saved.route?.level ?? (current.tool === "think" ? "deep" : chatter || !settings.thinking || settings.thinking === "auto" ? judged.level : settings.thinking)
  const budget = inputBudget(windowOf(model, level))

  // A chat longer than the model can take: condense the oldest turns first, so it remembers them.
  const { dropped, cut } = fitMessages(snapshot.system, history, current, model, budget, snapshot.summary)
  let condensed = summaryCovers(snapshot.summary, dropped, history)
  if (!condensed) {
    const summary = await condense(convId, snapshot.summary, dropped, history, model, signal)
    if (summary) {
      snapshot.summary = summary
      condensed = true
    }
  }

  // Whoever suits the question best takes it on, unless the chat is with an agent already.
  const chosen = saved.specialist ?? snapshot.specialist
  const [around, expert] = await Promise.all([
    surroundings(snapshot, current),
    snapshot.persona || judged.smallTalk || (level === "quick" && !chosen)
      ? undefined
      : specialistFor(current.text, "chat", { auto: settings.specialists !== false, chosen: chosen?.slug, current: pickReply(history.at(-1) ?? current, model)?.specialist?.slug }),
  ])
  if (expert && !saved.specialist) update((r) => (r.specialist = expert.who))
  // The project as it was before this message; what this reply writes is added as it goes.
  const project = projectAfter(history, model)
  const hasProject = Object.keys(project).length > 0
  const mine = () => conversations.find((c) => c.id === convId)?.turns.find((t) => t.id === turnId)?.replies.find((r) => r.id === replyId)
  const coding = aboutCode(current.text) || current.tool === "code" || !!snapshot.repo
  const tools = saved.route?.tools ??
    (canUseTools(model)
      ? toolNames({ smallTalk: judged.smallTalk, lookups: settings.lookups !== false, memory: around.remembers, cowork: around.files, repo: !!snapshot.repo, cut: !!cut.length, otherChats: around.otherChats, paidSearch: !!settings.search && paidModels(settings), coding, running: coding || current.attachments.some((a) => !isImage(a)) || level === "deep", versions: mustSearch(current.text), project: hasProject, mailing: aboutEmail([current, ...history.slice(-2)].map((t) => t.text).join("\n")), comparing })
      : [])
  // What it remembers about today's world may be wrong, unless the user gave it the page or file to go by.
  const first = saved.route ? saved.route.first : tools.includes("web_search") && !current.attachments.length && mustSearch(current.text) ? "web_search" : undefined
  const search = saved.route?.search ?? (!!settings.search && paidModels(settings) && !judged.smallTalk)
  const system = systemPrompt({
    now: new Date(),
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    locale: navigator.language,
    level,
    smallTalk: judged.smallTalk,
    tools,
    search,
    persona: snapshot.persona,
    specialist: expert?.rules,
    instructions: snapshot.system,
    notes: around.notes,
    repo: snapshot.repo && `${snapshot.repo.owner}/${snapshot.repo.repo}`,
    project: tools.includes("read_project_file") ? projectForPrompt(project, Math.min(40_000, budget)) : undefined,
    cut,
  })
  const { messages } = fitMessages(system, history, current, model, budget, snapshot.summary)
  const choice = chooseModels(model, level, { tools: tools.length > 0, vision: hasImages(messages), tokens: messages.reduce((n, m) => n + estimateTokens(m), 0) })
  const route: Route = saved.route ?? { level, models: choice.models, effort: choice.effort, tools, search, first, check: level === "deep" && !comparing, long: ((coding || hasProject || !!first) && level !== "quick") || undefined }
  update((r) => (r.route = route))

  const result = await ask({
    messages,
    models: route.models,
    effort: route.effort as Effort | undefined,
    tools: route.tools,
    check: route.check,
    long: route.long,
    first: route.first,
    search: route.search,
    credentials: settings,
    signal,
    events: replyEvents(update),
    job: {
      started: (id) => {
        update((r) => (r.job = id))
        void save(convId)
      },
    },
    context: {
      project: { files: () => apply(project, mine()?.files ?? []), change: (edits) => update((r) => (r.files = together(r.files ?? [], JSON.parse(JSON.stringify(edits)) as FileEdit[]))) },
      askAbout: (fields, callId) => waitForDraft(convId, replyId, callId, fields, [snapshot.system, ...snapshot.turns.slice(0, index + 1).map((t) => t.text), ...around.notes].join("\n"), signal),
      conversationId: convId, chats: conversations, attachments: current.attachments, files: snapshot.turns.slice(0, index + 1).flatMap((t) => t.attachments), repo: snapshot.repo, githubToken: settings.githubToken, siteSearch: siteSearch(), sitePass: settings.sitePass, signal },
    progress: saved.progress,
    answer: () => mine()?.text ?? "",
    page: () => {
      const files = apply(project, mine()?.files ?? [])
      const page = firstPage(files)
      return page && mine()?.files?.length ? { language: "html", path: page, project: stateOf(files) } : undefined
    },
    keep: (progress) => {
      update((r) => {
        r.progress = progress
        r.job = undefined
      })
      void save(convId)
    },
    resume,
  })
  // Of everything a search turned up, only what the answer used is worth listing.
  update((r) => r.sources && (r.sources = usedSources(r.sources, r.text)))
  const older = condensed ? undefined : "Older messages were left out to fit this model's memory."
  const links = unread.length ? `Couldn't read ${unread.join(", ")}, so it was answered without ${unread.length === 1 ? "that page" : "those pages"}.` : undefined
  return { notice: [links, older, choice.notice, result.notice].filter(Boolean).join(" ") || undefined }
}

// One read per message, shared by every reply to it (compare mode answers with two models).
const reading = new Map<string, Promise<string[]>>()

/**
 * Reads the links in a message (at most two, ones not attached already) and attaches the
 * pages to it, in the store and in `turn` (the caller's copy). Gives the hosts it couldn't read.
 */
function readLinks(convId: string, turn: Turn, signal: AbortSignal) {
  if (turn.linksRead) return Promise.resolve([])
  const links = linksToRead(turn.text, turn.attachments.map(pageSource).filter((u): u is string => !!u))
  if (!links.length) return Promise.resolve([])
  if (!reading.has(turn.id)) {
    const task = (async () => {
      const pages = await Promise.all(
        links.map((url) =>
          Promise.race([readPage(url, signal), new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), 15_000))]).catch((e) => {
            if (isAbort(e)) throw e
            return new URL(url).hostname.replace(/^www\./, "")
          }),
        ),
      )
      mutate(convId, (c) => {
        const t = c.turns.find((x) => x.id === turn.id)
        if (!t) return
        t.attachments.push(...pages.filter((p): p is Attachment => typeof p !== "string"))
        t.linksRead = true
      })
      return pages.filter((p): p is string => typeof p === "string")
    })().finally(() => reading.delete(turn.id))
    reading.set(turn.id, task)
  }
  return reading.get(turn.id)!.then((failed) => {
    // This reply's copy of the turn gets the pages too (each reply works on a snapshot).
    const stored = conversations.find((c) => c.id === convId)?.turns.find((t) => t.id === turn.id)
    if (stored) turn.attachments = JSON.parse(JSON.stringify(stored.attachments)) as Attachment[]
    return failed
  })
}

// One summary at a time per chat (compare mode answers with two models at once).
const condensing = new Map<string, Promise<HistorySummary | undefined>>()

/** Summarizes the turns that no longer fit (adding to the summary so far) and saves it on the chat. */
function condense(convId: string, previous: HistorySummary | undefined, dropped: Turn[], history: Turn[], model: ModelRef, signal: AbortSignal) {
  if (!condensing.has(convId)) {
    const from = previous ? history.findIndex((t) => t.id === previous.through) + 1 : 0
    const task = (async () => {
      let text = ""
      try {
        await streamChat({
          messages: summaryRequest(previous, dropped.slice(Math.max(0, from)), model),
          model,
          credentials: settings,
          signal,
          level: "normal",
          events: { text: (d) => (text += d), thinking: () => {}, servedBy: () => {} },
        })
      } catch (e) {
        if (isAbort(e)) throw e
        return undefined
      }
      if (!text.trim()) return undefined
      const summary = { text: text.trim(), through: dropped[dropped.length - 1].id }
      mutate(convId, (c) => (c.summary = summary))
      return summary
    })().finally(() => condensing.delete(convId))
    condensing.set(convId, task)
  }
  return condensing.get(convId)!
}
