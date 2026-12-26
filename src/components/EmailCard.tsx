import { createMemo, createSignal, Match, onMount, Show, Switch } from "solid-js"
import { asText, type EmailDraft, links, notReady, unknownIn } from "../lib/email"
import { siteEmail } from "../lib/route"
import { changeDraft, decideDraft, sendDraft } from "../lib/store"
import { IconCheck, IconExternal, IconMail } from "./icons"

/** An email the AI drafted, to be read, changed and sent, or not. The reply waits here for the user. */
export function EmailCard(props: { convId: string; replyId: string; draft: EmailDraft; live: boolean }) {
  const d = () => props.draft
  const open = () => d().state === "waiting" && props.live
  const [cc, setCc] = createSignal(!!props.draft.cc)
  const [asking, setAsking] = createSignal(false)
  const [wants, setWants] = createSignal("")
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal<string>()
  const [copied, setCopied] = createSignal(false)
  const problem = createMemo(() => notReady(d()))
  const to = createMemo(() => links(d()))
  const change = (fields: Partial<Pick<EmailDraft, "to" | "cc" | "subject" | "body">>) => changeDraft(props.convId, props.replyId, d().id, fields)
  const decide = (outcome: Partial<EmailDraft>) => decideDraft(props.convId, props.replyId, d().id, outcome)

  let card!: HTMLDivElement
  // It's waiting for them, so it has to be seen: from its start, when it's taller than the screen.
  onMount(() => {
    if (!open()) return
    setTimeout(() => {
      const view = card.closest(".thread")
      if (view && card.isConnected) card.scrollIntoView({ block: card.offsetHeight > view.clientHeight ? "start" : "nearest" })
    }, 80)
  })

  async function send() {
    setBusy(true)
    setError(undefined)
    try {
      await sendDraft(props.convId, props.replyId, d().id)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  async function copy() {
    const ok = await navigator.clipboard.writeText(asText(d())).then(() => true, () => false)
    if (!ok) return setError("It couldn't be copied. Select the text instead.")
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
    if (open()) decide({ state: "handed", handedTo: "copied" })
  }

  return (
    <div class="email-card" ref={card} role="group" aria-label="Email draft">
      <div class="project-head">
        <IconMail />
        <strong>
          <Switch fallback="Email draft">
            <Match when={open()}>Check this email before it goes</Match>
            <Match when={d().state === "sent"}>Email sent</Match>
            <Match when={d().state === "handed"}>Email draft · {d().handedTo === "copied" ? "copied" : `opened in ${d().handedTo}`}</Match>
            <Match when={d().state === "changes"}>Earlier draft · not sent</Match>
            <Match when={d().state === "declined" || d().state === "stopped"}>Email draft · not sent</Match>
          </Switch>
        </strong>
        <Show when={d().state === "sent"}>
          <span class="run-ok small-text">
            <IconCheck /> {d().at ? new Date(d().at!).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : ""}
          </span>
        </Show>
      </div>
      <Show
        when={open()}
        fallback={
          <div class="email-done">
            <div class="small-text muted">
              To {d().to || "nobody yet"}
              {d().cc ? `, cc ${d().cc}` : ""} · {d().subject}
            </div>
            <details>
              <summary class="small-text">Show the email</summary>
              <pre class="run-output">{d().body}</pre>
            </details>
          </div>
        }
      >
        <div class="email-fields">
          <label>
            <span>To</span>
            <input class="text-input" type="text" inputmode="email" autocapitalize="off" autocomplete="off" value={d().to} placeholder="name@example.com" disabled={busy()} onInput={(e) => change({ to: e.currentTarget.value })} />
          </label>
          <Show
            when={cc()}
            fallback={
              <button class="link-button email-cc" onClick={() => setCc(true)}>
                Add Cc
              </button>
            }
          >
            <label>
              <span>Cc</span>
              <input class="text-input" type="text" inputmode="email" autocapitalize="off" autocomplete="off" value={d().cc} disabled={busy()} onInput={(e) => change({ cc: e.currentTarget.value })} />
            </label>
          </Show>
          <label>
            <span>Subject</span>
            <input class="text-input" type="text" value={d().subject} disabled={busy()} onInput={(e) => change({ subject: e.currentTarget.value })} />
          </label>
          <label>
            <span>Message</span>
            <textarea class="text-input" rows={Math.min(18, Math.max(6, d().body.split("\n").length + 1))} value={d().body} disabled={busy()} onInput={(e) => change({ body: e.currentTarget.value })} />
          </label>
        </div>
        <Show when={unknownIn(d()).length}>
          <div class="notice email-warning" role="alert">
            You didn't give {unknownIn(d()).join(" or ")} yourself. Check it's the right address before you send.
          </div>
        </Show>
        <Show when={error()}>
          <div class="notice error" role="alert">
            {error()}
          </div>
        </Show>
        <Show when={asking()}>
          <form
            class="email-ask"
            onSubmit={(e) => {
              e.preventDefault()
              if (wants().trim()) decide({ state: "changes", wants: wants().trim() })
            }}
          >
            <input class="text-input" value={wants()} placeholder="What should be different?" aria-label="What should be different?" onInput={(e) => setWants(e.currentTarget.value)} ref={(el) => setTimeout(() => el.focus())} />
            <button class="button primary small-button" disabled={!wants().trim()}>
              Redraft
            </button>
          </form>
        </Show>
        <div class="project-actions">
          <Show when={siteEmail().ready}>
            <button class="button primary go small-button" disabled={busy() || !!problem()} title={problem()} onClick={() => void send()}>
              {busy() ? "Sending…" : "Approve & send"}
            </button>
          </Show>
          <Show when={to().gmail && !busy()}>
            <a class={`button ${siteEmail().ready ? "ghost" : "primary"} small-button`} href={to().gmail} target="_blank" rel="noopener noreferrer" onClick={() => decide({ state: "handed", handedTo: "Gmail" })}>
              <IconExternal /> Open in Gmail
            </a>
          </Show>
          <Show when={to().mail && !busy()}>
            <a class="button ghost small-button" href={to().mail} onClick={() => decide({ state: "handed", handedTo: "your mail app" })}>
              Mail app
            </a>
          </Show>
          <button class="button ghost small-button" disabled={busy()} onClick={() => void copy()}>
            {copied() ? "Copied" : "Copy"}
          </button>
          <button class="button ghost small-button" disabled={busy()} onClick={() => setAsking(!asking())}>
            Ask for a change
          </button>
          <button class="button ghost small-button" disabled={busy()} onClick={() => decide({ state: "declined" })}>
            Don't send
          </button>
        </div>
        <p class="muted small-text email-note">
          {siteEmail().ready ? `${problem() ?? `It goes from ${siteEmail().from}.`} Nothing is sent until you press Approve & send.` : "Nothing has been sent. Gmail or your mail app opens with this filled in, and you press send there."}
        </p>
      </Show>
    </div>
  )
}
