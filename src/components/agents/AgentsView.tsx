import { createEffect, createMemo, createResource, createSignal, For, on, Show } from "solid-js"
import { MAX_MEMBERS } from "../../../netlify/shared/team.ts"
import { agency, type AgentTask, assign, canCarryOn, carryOn, markSeen, removeTask, reportOf, stopTask, type TaskStep } from "../../lib/agency"
import { type AgentInfo, searchAgents, TEAMS, toolNotes } from "../../lib/agents"
import { download } from "../../lib/canvas"
import { parseFileChanges } from "../../lib/changes"
import { loadBrief, loadIndex } from "../../lib/roster"
import { pickTeam } from "../../lib/specialists"
import { chatWith, settings, updateSettings } from "../../lib/store"
import { setView } from "../../lib/view"
import { Modal } from "../Dialogs"
import { Enhance } from "../Enhance"
import { Markdown } from "../Markdown"
import { MemoryNotes } from "../Memory"
import { ModelPicker } from "../ModelPicker"
import { IconBot, IconChat, IconCopy, IconDownload, IconMenu, IconStop, IconTrash, IconX } from "../icons"

type Tab = "agency" | "tasks"
const PAGE = 60

export default function AgentsView(props: { onMenu: () => void }) {
  const [tab, setTab] = createSignal<Tab>(agency.tasks.length && !agency.tasks.some((t) => t.status === "preparing") ? "tasks" : "agency")
  const [index] = createResource(loadIndex)
  const [query, setQuery] = createSignal("")
  const [division, setDivision] = createSignal<string>()
  const [shown, setShown] = createSignal(PAGE)
  const [open, setOpen] = createSignal<AgentInfo>()
  const [team, setTeam] = createSignal<AgentInfo[]>([])
  const [job, setJob] = createSignal("")
  const [nobody, setNobody] = createSignal(false)
  const pick = () => {
    const picked = index() && job().trim() ? pickTeam(index()!.agents, job(), 4) : []
    setNobody(!picked.length)
    if (picked.length) setTeam(picked)
  }
  const results = createMemo(() => (index() ? searchAgents(index()!.agents, query(), division(), index()!.divisions) : []))
  const inTeam = (a: AgentInfo) => team().some((t) => t.slug === a.slug)
  const toggle = (a: AgentInfo) => setTeam((t) => (inTeam(a) ? t.filter((x) => x.slug !== a.slug) : t.length < MAX_MEMBERS ? [...t, a] : t))
  const divisionOf = (a: AgentInfo) => index()?.divisions[a.division]

  // Opening the reports counts as seeing them.
  createEffect(() => tab() === "tasks" && agency.tasks.length && markSeen())

  return (
    <div class="tool-view agents-view">
      <header class="topbar tool-top">
        <button class="icon-button mobile-only" aria-label="Open sidebar" onClick={props.onMenu}>
          <IconMenu />
        </button>
        <strong class="tool-title">Agents</strong>
        <span class="small-text muted agents-count">
          <Show when={index()}>{(i) => `${i().agents.length} specialists`}</Show>
        </span>
        <span class="spacer" />
        <ModelPicker single />
      </header>
      <div class="tabs-row omni-tabs" role="tablist">
        <button role="tab" aria-selected={tab() === "agency"} classList={{ on: tab() === "agency" }} onClick={() => setTab("agency")}>
          Agents
        </button>
        <button role="tab" aria-selected={tab() === "tasks"} classList={{ on: tab() === "tasks" }} onClick={() => setTab("tasks")}>
          Tasks & reports{agency.tasks.length ? ` (${agency.tasks.length})` : ""}
        </button>
      </div>
      <div class="tool-body agents-body" classList={{ "with-tray": tab() === "agency" && team().length > 0 }}>
        <Show when={tab() === "agency"}>
          <p class="lead">
            Specialist AI agents from{" "}
            <a href="https://github.com/msitarzewski/agency-agents" target="_blank" rel="noopener">
              The Agency
            </a>{" "}
            and{" "}
            <a href="https://github.com/affaan-m/ECC" target="_blank" rel="noopener">
              ECC
            </a>{" "}
            (both MIT). Pick one, or a team of up to {MAX_MEMBERS} who work in order, and give them a task. They plan it, do it, check it and report back, and keep going on the
            server when you close the app. In Chat, Code, Design and the other areas, the best-suited one is brought in for you.
          </p>
          <form
            class="pick-team ask ask-row"
            onSubmit={(e) => {
              e.preventDefault()
              if (job().trim()) pick()
              else e.currentTarget.querySelector("input")!.focus()
            }}
          >
            <input
              class="text-input"
              placeholder="Describe a job, e.g. launch a website for my café"
              aria-label="Describe a job"
              value={job()}
              onInput={(e) => (setJob(e.currentTarget.value), setNobody(false))}
            />
            <button class="button primary" type="submit" disabled={!index()}>
              Pick for me
            </button>
          </form>
          <Show when={nobody()}>
            <p class="small-text muted">Nobody stands out for that. Say a little more about the job, or choose below.</p>
          </Show>
          <Show when={index.error}>
            <p class="notice error small-text">Couldn't load the agents. Check your connection and reopen this screen.</p>
          </Show>
          <input class="text-input agents-search" type="search" placeholder="Search agents: SEO, React, pricing, security…" value={query()} onInput={(e) => (setQuery(e.currentTarget.value), setShown(PAGE))} />
          <div class="chips agents-divisions">
            <button class="chip" classList={{ on: !division() }} onClick={() => (setDivision(undefined), setShown(PAGE))}>
              All
            </button>
            <For each={Object.entries(index()?.divisions ?? {})}>
              {([id, d]) => (
                <button class="chip" classList={{ on: division() === id }} onClick={() => (setDivision(division() === id ? undefined : id), setShown(PAGE))}>
                  <span class="division-dot" style={{ background: d.color }} />
                  {d.label}
                </button>
              )}
            </For>
          </div>
          <Show when={!query() && !division() && index()}>
            <h2>Ready-made teams</h2>
            <div class="team-presets">
              <For each={TEAMS}>
                {(preset) => {
                  const members = () => preset.slugs.map((s) => index()!.agents.find((a) => a.slug === s)).filter((a): a is AgentInfo => !!a)
                  return (
                    <button class="team-preset" onClick={() => setTeam(members())}>
                      <strong>{preset.name}</strong>
                      <span class="small-text muted">{preset.hint}</span>
                      <span class="team-emojis">{members().map((a) => a.emoji ?? "🤖").join(" ")}</span>
                    </button>
                  )
                }}
              </For>
            </div>
            <h2>All agents</h2>
          </Show>
          <div class="agent-grid">
            <For each={results().slice(0, shown())}>
              {(a) => (
                <div class="agent-card" classList={{ picked: inTeam(a) }}>
                  <button class="agent-open" onClick={() => setOpen(a)}>
                    <span class="agent-emoji">{a.emoji ?? "🤖"}</span>
                    <span class="agent-text">
                      <strong>{a.name}</strong>
                      <span class="small-text agent-division">
                        <span class="division-dot" style={{ background: divisionOf(a)?.color }} /> {divisionOf(a)?.label}
                      </span>
                      <span class="small-text muted agent-desc">{a.vibe ?? a.description}</span>
                    </span>
                  </button>
                  <button class="small-button button agent-add" aria-pressed={inTeam(a)} onClick={() => toggle(a)} disabled={!inTeam(a) && team().length >= MAX_MEMBERS}>
                    {inTeam(a) ? "✓ In team" : "+ Add"}
                  </button>
                </div>
              )}
            </For>
          </div>
          <Show when={index() && !results().length}>
            <p class="muted">No agents match that.</p>
          </Show>
          <Show when={results().length > shown()}>
            <button class="button" onClick={() => setShown((n) => n + PAGE)}>
              Show more ({results().length - shown()} left)
            </button>
          </Show>
        </Show>
        <Show when={tab() === "tasks"}>
          <Tasks onAgency={() => setTab("agency")} />
        </Show>
      </div>
      <Show when={tab() === "agency" && team().length > 0}>
        <AssignTray
          team={team()}
          job={job()}
          onRemove={(a) => setTeam((t) => t.filter((x) => x.slug !== a.slug))}
          onAssigned={() => {
            setTeam([])
            setJob("")
            setTab("tasks")
          }}
        />
      </Show>
      <Show when={open()}>
        {(a) => <AgentSheet agent={a()} division={divisionOf(a())?.label} inTeam={inTeam(a())} onToggle={() => toggle(a())} onClose={() => setOpen(undefined)} />}
      </Show>
    </div>
  )
}

function AgentSheet(props: { agent: AgentInfo; division?: string; inTeam: boolean; onToggle: () => void; onClose: () => void }) {
  const [showBrief, setShowBrief] = createSignal(false)
  const [brief] = createResource(() => props.agent.slug, loadBrief)
  const notes = () => toolNotes(props.agent.tools)
  return (
    <Modal title={`${props.agent.emoji ?? "🤖"} ${props.agent.name}`} onClose={props.onClose}>
      <p class="small-text muted">{props.division}</p>
      <Show when={props.agent.vibe}>
        <p>
          <em>{props.agent.vibe}</em>
        </p>
      </Show>
      <p class="small-text">{props.agent.description}</p>
      <Show when={notes().length}>
        <p class="small-text muted">Its tools in Jonny's AI:</p>
        <ul class="small-text omni-list">
          <For each={notes()}>{(n) => <li>{n}</li>}</For>
        </ul>
      </Show>
      <div class="ai-row">
        <button class="button primary" onClick={props.onToggle}>
          {props.inTeam ? "Remove from team" : "Give it a task"}
        </button>
        <button
          class="button"
          disabled={!brief()}
          onClick={() => {
            chatWith(props.agent.name, brief()!)
            setView("chat")
          }}
        >
          <IconChat /> Chat with {props.agent.name}
        </button>
      </div>
      <button class="link-button" onClick={() => setShowBrief(!showBrief())}>
        {showBrief() ? "Hide the full brief" : "Read the full brief"}
      </button>
      <Show when={showBrief()}>
        <Show when={brief()} fallback={<p class="small-text muted">Loading…</p>}>
          {(b) => <Markdown class="agent-brief" text={b()} />}
        </Show>
      </Show>
    </Modal>
  )
}

function AssignTray(props: { team: AgentInfo[]; job: string; onRemove: (a: AgentInfo) => void; onAssigned: () => void }) {
  const [task, setTask] = createSignal(props.job)
  // A job described after somebody was already picked fills an empty box, never one that's been typed in.
  createEffect(on(() => props.team, () => !task().trim() && setTask(props.job), { defer: true }))
  const [cowork, setCowork] = createSignal(false)
  const [error, setError] = createSignal<string>()
  const go = () => {
    const text = task().trim()
    if (!text) return
    void assign(text, props.team, { cowork: cowork(), plan: planning() })
    setTask("")
    props.onAssigned()
  }
  return (
    <div class="assign-tray ask">
      <div class="tray-team">
        <For each={props.team}>
          {(a, i) => (
            <span class="tray-chip">
              {i() > 0 ? <span class="muted">→</span> : null}
              {a.emoji ?? "🤖"} {a.name}
              <button class="icon-button small" aria-label={`Remove ${a.name}`} onClick={() => props.onRemove(a)}>
                <IconX />
              </button>
            </span>
          )}
        </For>
      </div>
      <textarea
        class="text-input"
        rows={3}
        placeholder={props.team.length > 1 ? "What should the team do? They work in this order, each building on the last." : `What should ${props.team[0].name} do?`}
        value={task()}
        onInput={(e) => setTask(e.currentTarget.value)}
      />
      <div class="ai-row">
        <label class="small-text">
          <input type="checkbox" checked={cowork()} onChange={(e) => setCowork(e.currentTarget.checked)} /> Include Cowork files
        </label>
        <PlanToggle />
        <span class="spacer" />
        <Enhance kind="agents" text={task()} onText={setTask} onError={setError} />
        <button class="button primary" disabled={!task().trim()} onClick={go}>
          Assign{props.team.length > 1 ? " to team" : ""}
        </button>
      </div>
      <Show when={error()}>
        <p class="notice error small-text">{error()}</p>
      </Show>
      <p class="small-text muted">
        Agents can open web pages and your included files while they work. {planning() ? "Planning and checking use 2 to 4 extra AI requests." : ""}
      </p>
    </div>
  )
}

/** Plan first, check at the end. On unless turned off; the choice is kept. */
const planning = () => settings.agentPlan !== false
function PlanToggle() {
  return (
    <label class="small-text">
      <input type="checkbox" checked={planning()} onChange={(e) => updateSettings({ agentPlan: e.currentTarget.checked })} /> Plan first, check the result
    </label>
  )
}

const STATUS: Record<AgentTask["status"], string> = { preparing: "Getting ready…", running: "Working…", done: "Reported back", error: "Stopped with an error", stopped: "Stopped" }

const isWork = (s: TaskStep) => (s.kind ?? "work") === "work"

/** What agents remember between tasks. The same notes are in Settings, since Chat uses them too. */
function Memory() {
  return (
    <details class="omni-card memory">
      <summary>
        <strong>Memory</strong>
        <span class="small-text muted">{agency.notes.length ? `${agency.notes.length} note${agency.notes.length === 1 ? "" : "s"} for future tasks and chats` : "Things the AI should know every time"}</span>
      </summary>
      <p class="small-text muted">Agents see these notes, and the results of your last few tasks, when you give them something new. Chat sees the notes too. Either can add to them. Kept on this device.</p>
      <MemoryNotes />
    </details>
  )
}

/** "Step 2 of 4" with a bar, while a task runs. */
function Progress(props: { task: AgentTask }) {
  const done = () => props.task.steps.filter((s) => s.status === "done").length
  const now = () => props.task.steps.find((s) => s.status === "running")
  return (
    <div class="task-progress" role="status">
      <div class="progress" role="progressbar" aria-valuemin="0" aria-valuemax={props.task.steps.length} aria-valuenow={done()}>
        <span style={{ width: `${(done() / props.task.steps.length) * 100}%` }} />
      </div>
      <span class="small-text muted">
        {now() ? `${done() + 1 > props.task.steps.length ? props.task.steps.length : done() + 1} of ${props.task.steps.length}: ${now()!.name}` : "Starting…"}
        {props.task.job ? " · keeps going if you close the app" : ""}
      </span>
    </div>
  )
}

/** Asks the same agents to change or add to finished work, with their reports to hand. */
function FollowUp(props: { task: AgentTask }) {
  const [text, setText] = createSignal("")
  const [index] = createResource(loadIndex)
  const agents = () => props.task.steps.filter(isWork).flatMap((s) => index()?.agents.find((a) => a.slug === s.slug) ?? [])
  // Small changes go to whoever finished the work; a team can be sent round again.
  const [whole, setWhole] = createSignal(false)
  const go = () => {
    const chosen = whole() ? agents() : agents().slice(-1)
    if (!text().trim() || !chosen.length) return
    void assign(text().trim(), chosen, { cowork: !!props.task.cowork, plan: whole() && planning() }, props.task)
    setText("")
  }
  return (
    <form
      class="follow-up"
      onSubmit={(e) => {
        e.preventDefault()
        go()
      }}
    >
      <input class="text-input" placeholder={`Follow up: "make it shorter", "now do the pricing page"…`} aria-label="Follow up" value={text()} onInput={(e) => setText(e.currentTarget.value)} />
      <button class="button ghost" type="submit" disabled={!text().trim() || !agents().length}>
        Send
      </button>
      <Show when={agents().length > 1}>
        <label class="small-text">
          <input type="checkbox" checked={whole()} onChange={(e) => setWhole(e.currentTarget.checked)} /> Whole team (otherwise {agents().at(-1)?.name})
        </label>
      </Show>
    </form>
  )
}

function Tasks(props: { onAgency: () => void }) {
  const [permission, setPermission] = createSignal(typeof Notification === "undefined" ? "unsupported" : Notification.permission)
  return (
    <>
      <Show when={permission() === "default"}>
        <div class="ai-row">
          <button class="button small-button" onClick={() => void Notification.requestPermission().then(setPermission)}>
            Notify me when reports are ready
          </button>
        </div>
      </Show>
      <Memory />
      <Show when={!agency.tasks.length}>
        <div class="cw-empty">
          <IconBot />
          <h3>No tasks yet</h3>
          <p class="muted">Pick an agent or a team, give them a task, and their reports appear here.</p>
          <button class="button primary" onClick={props.onAgency}>
            Browse agents
          </button>
        </div>
      </Show>
      <For each={agency.tasks}>{(t) => <TaskCard task={t} />}</For>
    </>
  )
}

function TaskCard(props: { task: AgentTask }) {
  const t = () => props.task
  const [saved, setSaved] = createSignal<string>()
  const active = () => t().status === "preparing" || t().status === "running"
  const files = createMemo(() => {
    // The last version of a file wins, so a team that improves one file saves it once.
    const all = t().steps.flatMap((s) => (s.status === "done" && isWork(s) ? parseFileChanges(s.text) : []))
    return [...new Map(all.map((f) => [f.path, f])).values()]
  })
  const saveFiles = async () => {
    const { writeText, restoreCowork } = await import("../../lib/coworkspace")
    await restoreCowork()
    for (const f of files()) writeText(f.path, f.content)
    setSaved(`Saved ${files().length} file${files().length === 1 ? "" : "s"} to Cowork.`)
  }
  const saveReport = async () => {
    const { writeText, restoreCowork, findFile } = await import("../../lib/coworkspace")
    await restoreCowork()
    const base = `report-${t().steps.filter(isWork).map((s) => s.slug.split("-").pop()).join("-")}`.slice(0, 60)
    let path = `${base}.md`
    for (let n = 2; findFile(path); n++) path = `${base} (${n}).md`
    writeText(path, reportOf(t()))
    setSaved(`Saved to Cowork as ${path}.`)
  }
  return (
    <article class="omni-card task-card">
      <header class="omni-card-head">
        <span class="team-emojis">{t().steps.filter(isWork).map((s) => s.emoji ?? "🤖").join("")}</span>
        <div class="omni-card-title">
          <strong>{t().steps.filter(isWork).map((s) => s.name).join(" → ")}</strong>
          <span class="small-text muted">
            {STATUS[t().status]} · {new Date(t().at).toLocaleString()}
            {t().follows ? " · follow-up" : ""}
          </span>
        </div>
        <Show when={active()}>
          <button class="icon-button" aria-label="Stop" title="Stop" onClick={() => stopTask(t().id)}>
            <IconStop />
          </button>
        </Show>
        <button class="icon-button" aria-label="Remove task" title="Remove" onClick={() => removeTask(t().id)}>
          <IconTrash />
        </button>
      </header>
      <p class="task-text">{t().task}</p>
      <Show when={t().context.length}>
        <p class="small-text muted">With: {t().context.join(", ")}</p>
      </Show>
      <Show when={active()}>
        <Progress task={t()} />
      </Show>
      <For each={t().steps}>
        {(s, i) => (
          <details class="task-step" open={s.status === "running" || (!active() && i() === t().steps.findLastIndex(isWork)) || s.status === "error"}>
            <summary>
              <span class={`step-dot ${s.status}`} />
              {s.emoji ?? "🤖"} <strong>{s.name}</strong>
              <span class="small-text muted">
                {" "}
                · {s.status === "waiting" ? "waiting" : s.status === "running" ? (s.doing?.[0] ? `${s.doing[0]}…` : (s.activity?.at(-1) ?? "working…")) : s.status === "done" ? (s.kind === "plan" ? "planned" : s.kind === "check" ? "checked" : "reported") : "failed"}
              </span>
            </summary>
            <Show when={s.activity?.length}>
              <ul class="step-activity small-text muted">
                <For each={s.activity}>{(a) => <li>{a}</li>}</For>
              </ul>
            </Show>
            <Show when={s.text}>
              <Markdown class="step-report" title={s.name} text={s.text} />
            </Show>
            <Show when={s.error}>
              <p class="notice error small-text">{s.error}</p>
            </Show>
            <Show when={s.notice}>
              <p class="notice small-text">{s.notice}</p>
            </Show>
          </details>
        )}
      </For>
      <Show when={t().error && !t().steps.some((s) => s.error === t().error)}>
        <p class="notice error small-text">{t().error}</p>
      </Show>
      <Show when={canCarryOn(t())}>
        <div class="ai-row">
          <button class="button primary small-button" onClick={() => void carryOn(t().id)}>
            Carry on from here
          </button>
          <span class="small-text muted">Finished steps are kept.</span>
        </div>
      </Show>
      <Show when={!active() && t().steps.some((s) => s.text)}>
        <div class="ai-row">
          <Show when={files().length}>
            <button class="button primary small-button" onClick={() => void saveFiles()}>
              Save {files().length} file{files().length === 1 ? "" : "s"} to Cowork
            </button>
          </Show>
          <button class="button small-button" onClick={() => void saveReport()}>
            Save report to Cowork
          </button>
          <button class="button small-button" onClick={() => void navigator.clipboard?.writeText(reportOf(t()))}>
            <IconCopy /> Copy
          </button>
          <button class="button small-button" onClick={() => download("agent-report.md", reportOf(t()), "text/markdown")}>
            <IconDownload /> Download
          </button>
        </div>
        <Show when={saved()}>
          <p class="small-text muted">{saved()}</p>
        </Show>
        <FollowUp task={t()} />
      </Show>
    </article>
  )
}
