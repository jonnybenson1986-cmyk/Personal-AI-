import { createMemo, createSignal, For, Show } from "solid-js"
import { diffRows } from "../lib/diff"

const PAGE = 400

/** What changed in a file, line by line, with unchanged stretches folded away. */
export function DiffView(props: { before?: string; after?: string }) {
  const rows = createMemo(() => diffRows(props.before, props.after))
  const [shown, setShown] = createSignal(PAGE)
  return (
    <div class="diff" role="table" aria-label="Changes">
      <Show when={rows().some((r) => r.type === "add" || r.type === "del")} fallback={<div class="diff-gap">No changes</div>}>
        <For each={rows().slice(0, shown())}>
          {(r) =>
            r.type === "gap" ? (
              <div class="diff-gap">{r.text}</div>
            ) : (
              <div class={`diff-row ${r.type}`} role="row">
                <span class="diff-no">{r.a ?? ""}</span>
                <span class="diff-no">{r.b ?? ""}</span>
                <span class="diff-sign">{r.type === "add" ? "+" : r.type === "del" ? "−" : ""}</span>
                <code>{r.text || " "}</code>
              </div>
            )
          }
        </For>
        <Show when={rows().length > shown()}>
          <button class="link-button" onClick={() => setShown((n) => n + PAGE * 4)}>
            Show more ({rows().length - shown()} lines)
          </button>
        </Show>
      </Show>
    </div>
  )
}
