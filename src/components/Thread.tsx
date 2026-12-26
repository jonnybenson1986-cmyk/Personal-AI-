import { createEffect, createSignal, For, on, onCleanup, onMount, Show } from "solid-js"
import { catalog } from "../lib/catalog"
import { isImage } from "../lib/history"
import { modelLabel } from "../lib/models"
import { NOBODY } from "../lib/roster"
import { withoutMade } from "../lib/sandbox/report"
import type { Specialist } from "../lib/specialists"
import { carryOn, conversations, editAndResend, isStreaming, regenerate, setSpecialist } from "../lib/store"
import { findTool } from "../lib/tools"
import { EmailCard } from "./EmailCard"
import { Markdown } from "./Markdown"
import { ProjectCard } from "./ProjectCard"
import { PushCard } from "./PushCard"
import { Runs } from "./Runs"
import { SpecialistDialog, SpecialistTag } from "./Specialist"
import type { Conversation, Reply, Turn } from "../lib/types"
import { IconCheck, IconCopy, IconEdit, IconFile, IconRefresh, IconX } from "./icons"

function CopyButton(props: { text: () => string; label?: string }) {
  const [done, setDone] = createSignal(false)
  return (
    <button
      class="icon-button small"
      title="Copy"
      aria-label={props.label ?? "Copy"}
      onClick={async () => {
        await navigator.clipboard.writeText(props.text())
        setDone(true)
        setTimeout(() => setDone(false), 1500)
      }}
    >
      <Show when={done()} fallback={<IconCopy />}>
        <IconCheck />
      </Show>
    </button>
  )
}

/** Something it tried that didn't work out. */
const failed = (step: string) => /^(Couldn't|Didn't)\b|^Ran the \w+: (?!it works)/.test(step)

function ReplyView(props: { reply: Reply; last: boolean; convId: string; compare: boolean; turn: Turn }) {
  const r = () => props.reply
  const [showThinking, setShowThinking] = createSignal(false)
  const [choosing, setChoosing] = createSignal(false)
  const chosen = () => conversations.find((c) => c.id === props.convId)?.specialist?.slug
  const choose = (choice: string | undefined, picked?: Specialist) => setSpecialist(props.convId, picked ?? (choice === NOBODY ? { slug: NOBODY, name: "Just the assistant", emoji: "💬" } : undefined))
  const thinkingActive = () => r().status === "streaming" && r().thinking !== "" && r().text === ""
  return (
    <div class="reply">
      <div class="reply-model">
        <span class="dot" />
        {modelLabel(r().model, catalog())}
        {/* "Auto" picks a model per message; say which one answered. */}
        <Show when={r().servedBy && !r().servedBy!.startsWith(r().model.id.replace(/:free$/, ""))}>
          <span class="served-by">· {modelLabel(r().servedBy!, catalog())}</span>
        </Show>
        <SpecialistTag who={r().specialist} onClick={() => setChoosing(true)} />
        <Show when={choosing()}>
          <SpecialistDialog chosen={chosen()} onPick={choose} onClose={() => setChoosing(false)} />
        </Show>
      </div>
      <Show when={r().thinking}>
        <button class="thinking-toggle" onClick={() => setShowThinking(!showThinking())} aria-expanded={showThinking()}>
          <span class={thinkingActive() ? "shimmer" : ""}>{thinkingActive() ? "Thinking…" : "Thought process"}</span>
          <span class="caret">{showThinking() ? "▾" : "▸"}</span>
        </button>
        <Show when={showThinking()}>
          <div class="thinking">
            <Markdown text={r().thinking} />
          </div>
        </Show>
      </Show>
      <Show when={r().activity?.length}>
        <ul class="steps-taken" aria-label="What it did">
          <For each={r().activity}>
            {(a) => (
              <li class={failed(a) ? "failed" : undefined}>
                {failed(a) ? <IconX /> : <IconCheck />} {a}
              </li>
            )}
          </For>
        </ul>
      </Show>
      <Show when={r().doing?.length}>
        <ul class="steps-taken now" role="status">
          <For each={r().doing}>
            {(d) => (
              <li>
                <span class="doing-dot" aria-hidden="true" />
                <span class="shimmer">{d}…</span>
              </li>
            )}
          </For>
        </ul>
      </Show>
      <Show when={r().status === "streaming" && !r().text && !r().doing?.length && (!r().thinking || !!r().activity?.length)}>
        <div class="typing" aria-label="Waiting for response">
          <span />
          <span />
          <span />
        </div>
      </Show>
      <Show when={r().text}>
        <Markdown text={withoutMade(r().text, r().runs)} />
      </Show>
      <Show when={r().runs?.length}>
        <Runs runs={r().runs!} />
      </Show>
      <For each={r().emails}>{(d) => <EmailCard convId={props.convId} replyId={r().id} draft={d} live={r().status === "streaming"} />}</For>
      <Show when={r().checking}>
        <p class="small-text shimmer" role="status">
          Checking the answer…
        </p>
      </Show>
      <Show when={r().sources?.length && r().status !== "streaming"}>
        <details class="sources">
          <summary>
            {r().sources!.length} source{r().sources!.length === 1 ? "" : "s"}
          </summary>
          <ol>
            <For each={r().sources}>
              {(s) => (
                <li>
                  <a href={/^https?:/i.test(s.url) ? s.url : undefined} target="_blank" rel="noopener noreferrer">
                    {s.title}
                  </a>
                </li>
              )}
            </For>
          </ol>
        </details>
      </Show>
      <Show when={conversations.find((c) => c.id === props.convId)}>{(conv) => <ProjectCard conv={conv()} turnId={props.turn.id} reply={r()} />}</Show>
      <PushCard reply={r()} repo={props.turn.repo} convId={props.convId} />
      <Show when={r().error}>
        <div class={r().status === "error" ? "notice error" : "notice"}>
          {r().error}
          <Show when={r().status === "error" && r().progress && props.last}>
            <div class="carry-on">
              <button class="button ghost small-button" onClick={() => carryOn(props.convId, props.turn.id, r().id)}>
                Carry on from here
              </button>
              <span class="small-text">The steps above are kept.</span>
            </div>
          </Show>
        </div>
      </Show>
      <Show when={r().status === "stopped"}>
        <div class="muted small-text">Stopped</div>
      </Show>
      <Show when={r().status !== "streaming"}>
        <div class="reply-actions">
          <CopyButton text={() => r().text} label="Copy response" />
          <Show when={props.last && !props.compare}>
            <button class="icon-button small" title="Regenerate" aria-label="Regenerate response" onClick={() => regenerate(props.convId)}>
              <IconRefresh />
            </button>
          </Show>
        </div>
      </Show>
    </div>
  )
}

function TurnView(props: { turn: Turn; last: boolean; conv: Conversation }) {
  const [editing, setEditing] = createSignal(false)
  const [draft, setDraft] = createSignal("")
  const compare = () => props.turn.replies.length > 1
  return (
    <div class="turn">
      <div class="user-row">
        <Show
          when={editing()}
          fallback={
            <div class="user-message">
              <Show when={props.turn.attachments.length}>
                <div class="user-attachments">
                  <For each={props.turn.attachments}>
                    {(a) => (
                      <Show when={isImage(a)} fallback={<span class="file-chip"><IconFile />{a.name}</span>}>
                        <img src={`data:${a.mediaType};base64,${a.data}`} alt={a.name} />
                      </Show>
                    )}
                  </For>
                </div>
              </Show>
              <Show when={findTool(props.turn.tool)}>
                {(t) => <span class="tool-tag">{t().label}</span>}
              </Show>
              <Show when={props.turn.text}>
                <div class="bubble">{props.turn.text}</div>
              </Show>
              <div class="user-actions">
                <CopyButton text={() => props.turn.text} label="Copy message" />
                <Show when={!isStreaming(props.conv.id)}>
                  <button
                    class="icon-button small"
                    title="Edit"
                    aria-label="Edit message"
                    onClick={() => {
                      setDraft(props.turn.text)
                      setEditing(true)
                    }}
                  >
                    <IconEdit />
                  </button>
                </Show>
              </div>
            </div>
          }
        >
          <div class="edit-box">
            <textarea value={draft()} onInput={(e) => setDraft(e.currentTarget.value)} rows={3} ref={(el) => setTimeout(() => el.focus())} />
            <div class="edit-actions">
              <button class="button ghost" onClick={() => setEditing(false)}>
                Cancel
              </button>
              <button
                class="button primary"
                disabled={!draft().trim()}
                onClick={() => {
                  setEditing(false)
                  editAndResend(props.conv.id, props.turn.id, draft().trim())
                }}
              >
                Send
              </button>
            </div>
          </div>
        </Show>
      </div>
      <div class={compare() ? "replies compare" : "replies"}>
        <For each={props.turn.replies}>{(reply) => <ReplyView reply={reply} last={props.last} convId={props.conv.id} compare={compare()} turn={props.turn} />}</For>
      </div>
      <Show when={props.last && compare() && !isStreaming(props.conv.id)}>
        <div class="compare-actions">
          <button class="button ghost" onClick={() => regenerate(props.conv.id)}>
            <IconRefresh /> Regenerate both
          </button>
        </div>
      </Show>
    </div>
  )
}

export function Thread(props: { conv: Conversation }) {
  let scroller!: HTMLDivElement
  let inner!: HTMLDivElement
  let pinned = true
  let lastTop = 0
  const toBottom = () => scroller.scrollTo({ top: scroller.scrollHeight })

  // Follow new content while the reader is at the bottom; stop if they scroll up.
  onMount(() => {
    const observer = new ResizeObserver(() => pinned && toBottom())
    observer.observe(inner)
    onCleanup(() => observer.disconnect())
  })
  createEffect(
    on(
      () => props.conv.id,
      () => {
        pinned = true
        queueMicrotask(toBottom)
      },
    ),
  )
  createEffect(on(() => props.conv.turns.length, () => (pinned = true), { defer: true }))

  return (
    <div
      class="thread"
      ref={scroller}
      onScroll={() => {
        // Something tall can turn up between a scroll and hearing about it, which looks like being
        // far from the end. Only going up means the reader has left it.
        const top = scroller.scrollTop
        pinned = scroller.scrollHeight - top - scroller.clientHeight < 80 || (pinned && top >= lastTop)
        lastTop = top
      }}
    >
      <div class="thread-inner" ref={inner}>
        <For each={props.conv.turns}>{(turn, i) => <TurnView turn={turn} conv={props.conv} last={i() === props.conv.turns.length - 1} />}</For>
      </div>
    </div>
  )
}
