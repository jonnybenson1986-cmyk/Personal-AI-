import { createSignal, For, onMount, Show } from "solid-js"
import { agency, forgetAll, forgetNote, keepNote, restoreAgency } from "../lib/agency"
import { IconX } from "./icons"

const FROM: Record<string, string> = { you: "from you", chat: "from a chat" }

/** What the assistant and agents remember, for the user to see, add to and remove. */
export function MemoryNotes() {
  const [text, setText] = createSignal("")
  onMount(() => void restoreAgency())
  return (
    <>
      <form
        class="inline"
        onSubmit={(e) => {
          e.preventDefault()
          if (text().trim()) keepNote(text())
          setText("")
        }}
      >
        <input class="text-input" placeholder="e.g. My shop is in Manchester and sells vintage lamps" aria-label="New note" value={text()} onInput={(e) => setText(e.currentTarget.value)} />
        <button class="button ghost" type="submit" disabled={!text().trim()}>
          Add
        </button>
      </form>
      <ul class="memory-list">
        <For each={agency.notes}>
          {(n) => (
            <li>
              <span>
                {n.text} <small class="muted">{FROM[n.from] ?? "from an agent"}</small>
              </span>
              <button type="button" class="icon-button small" aria-label="Forget this" title="Forget" onClick={() => forgetNote(n.id)}>
                <IconX />
              </button>
            </li>
          )}
        </For>
      </ul>
      <Show when={agency.notes.length > 1}>
        <button type="button" class="link-button" onClick={() => confirm("Forget every note?") && forgetAll()}>
          Forget everything
        </button>
      </Show>
    </>
  )
}
