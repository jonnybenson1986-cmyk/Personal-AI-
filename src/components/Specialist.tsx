import { createMemo, createResource, createSignal, For, Show } from "solid-js"
import { Portal } from "solid-js/web"
import { type AgentInfo, searchAgents } from "../lib/agents"
import { asSpecialist, loadIndex, NOBODY } from "../lib/roster"
import type { Specialist } from "../lib/specialists"
import { Modal } from "./Dialogs"

/** Who took a piece of work on, beside it. */
export function SpecialistTag(props: { who?: Specialist; onClick?: () => void }) {
  return (
    <Show when={props.who}>
      {(w) => (
        <Show
          when={props.onClick}
          fallback={
            <span class="specialist-tag" title={`Taken on by the ${w().name}`}>
              {w().emoji ?? "🤖"} {w().name}
            </span>
          }
        >
          <button type="button" class="specialist-tag" title="Picked for this question. Tap to choose somebody else." onClick={props.onClick}>
            {w().emoji ?? "🤖"} {w().name}
          </button>
        </Show>
      )}
    </Show>
  )
}

const MOST_SHOWN = 40

/** Chooses who answers in a chat: picked for each question, somebody in particular, or nobody. */
export function SpecialistDialog(props: { chosen?: string; onPick: (choice: string | undefined, who?: Specialist) => void; onClose: () => void }) {
  const [index] = createResource(loadIndex)
  const [query, setQuery] = createSignal("")
  const found = createMemo(() => (index() ? searchAgents(index()!.agents, query(), undefined, index()!.divisions) : []))
  const pick = (choice: string | undefined, a?: AgentInfo) => {
    props.onPick(choice, a && asSpecialist(a))
    props.onClose()
  }
  const row = (on: boolean, emoji: string, name: string, hint: string, go: () => void) => (
    <button type="button" class={`specialist-row ${on ? "on" : ""}`} aria-pressed={on} onClick={go}>
      <span class="agent-emoji">{emoji}</span>
      <span>
        <strong>{name}</strong>
        <small>{hint}</small>
      </span>
    </button>
  )
  return (
    <Portal>
      <Modal title="Who should answer?" onClose={props.onClose}>
        <div class="specialist-list">
          {row(!props.chosen, "✨", "Picked for each question", "The best match of the agents, or just the assistant when nobody stands out", () => pick(undefined))}
          {row(props.chosen === NOBODY, "💬", "Just the assistant", "No specialist in this chat", () => pick(NOBODY))}
        </div>
        <input class="text-input" type="search" placeholder={`Search ${index()?.agents.length ?? ""} specialists: tax, React, SEO…`} aria-label="Search specialists" value={query()} onInput={(e) => setQuery(e.currentTarget.value)} />
        <Show when={index.error}>
          <p class="notice error small-text">Couldn't load the agents. Check your connection.</p>
        </Show>
        <div class="specialist-list scroll">
          <For each={found().slice(0, MOST_SHOWN)}>{(a) => row(props.chosen === a.slug, a.emoji ?? "🤖", a.name, a.vibe ?? a.description, () => pick(a.slug, a))}</For>
          <Show when={found().length > MOST_SHOWN}>
            <p class="small-text muted">{found().length - MOST_SHOWN} more: search to narrow it down.</p>
          </Show>
          <Show when={index() && !found().length}>
            <p class="small-text muted">Nobody matches that.</p>
          </Show>
        </div>
      </Modal>
    </Portal>
  )
}
