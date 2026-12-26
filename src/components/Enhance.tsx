import { createSignal, Show } from "solid-js"
import { enhance, type PromptKind } from "../lib/enhance"
import { errorMessage } from "../lib/providers"
import type { Specialist } from "../lib/specialists"
import { IconSparkle, IconUndo } from "./icons"
import { SpecialistTag } from "./Specialist"

/** "Improve" next to a prompt box: rewrites what's typed for the tool it's for, with a way back. */
export function Enhance(props: { kind: PromptKind; text: string; onText: (t: string) => void; onError: (e: string | undefined) => void; disabled?: boolean }) {
  const [busy, setBusy] = createSignal(false)
  // The original, while the box still holds the improved version of it.
  const [was, setWas] = createSignal<{ from: string; to: string; by?: Specialist }>()
  const undoable = () => !!was() && props.text === was()!.to
  async function go() {
    const from = props.text
    setBusy(true)
    props.onError(undefined)
    try {
      const { text: to, by } = await enhance(props.kind, from)
      // Typed in the meantime: theirs wins.
      if (props.text !== from) return
      setWas({ from, to, by })
      props.onText(to)
    } catch (e) {
      props.onError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Show
      when={!undoable()}
      fallback={
        <>
          <SpecialistTag who={was()!.by} />
          <button type="button" class="button ghost small-button" aria-label="Back to mine" title="Back to mine" onClick={() => props.onText(was()!.from)}>
            <IconUndo /> <span class="label">Back to mine</span>
          </button>
        </>
      }
    >
      <button type="button" class="button ghost small-button" aria-label={busy() ? "Improving…" : "Improve"} title="Rewrites your idea as a fuller prompt (uses the chat model)" disabled={busy() || !props.text.trim() || props.disabled} onClick={() => void go()}>
        <IconSparkle /> <span class={`label ${busy() ? "shimmer" : ""}`}>{busy() ? "Improving…" : "Improve"}</span>
      </button>
    </Show>
  )
}
