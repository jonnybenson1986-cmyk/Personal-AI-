import { createMemo, createResource, createSignal, For, Show } from "solid-js"
import type { FileChange } from "../../lib/changes"
import { applyReply, turnFiles, undoApply } from "../../lib/codeai"
import { diffStats } from "../../lib/diff"
import { type CodeTurn, exists, readFile, ws } from "../../lib/workspace"
import { DiffView } from "../DiffView"
import { IconCheck } from "../icons"

/** The files an answer wants to change: what the check found, a diff of each, and applying them. */
export function TurnReview(props: { turn: CodeTurn; onApplied: () => void }) {
  const t = () => props.turn
  const files = createMemo(() => (t().status === "streaming" ? [] : turnFiles(t())))
  const [skip, setSkip] = createSignal<string[]>([])
  const chosen = () => files().filter((f) => !skip().includes(f.path))
  const errors = () => (t().problems ?? []).filter((p) => !p.warning)
  const count = (n: number) => `${n} file${n === 1 ? "" : "s"}`
  return (
    <Show when={files().length}>
      <div class="turn-review">
        <Show when={t().problems}>
          <div class={`check-result ${errors().length ? "bad" : "ok"}`} role="status">
            <Show when={!errors().length} fallback={<strong>Still has {errors().length === 1 ? "a problem" : `${errors().length} problems`}. Look before applying.</strong>}>
              <IconCheck /> Checked: no syntax errors or missing files
            </Show>
            <For each={t().problems}>
              {(p) => (
                <div class="small-text">
                  <code>
                    {p.path}
                    {p.line ? `:${p.line}` : ""}
                  </code>{" "}
                  {p.message}
                </div>
              )}
            </For>
          </div>
        </Show>
        <For each={files()}>
          {(f) => (
            <FileReview
              file={f}
              applied={!!t().applied}
              included={!skip().includes(f.path)}
              onInclude={(yes) => setSkip((s) => (yes ? s.filter((p) => p !== f.path) : [...s, f.path]))}
            />
          )}
        </For>
        <div class="apply-row">
          <Show
            when={!t().applied}
            fallback={
              <>
                <span class="small-text muted">Applied. Review, then commit & push.</span>
                <Show when={t().undo}>
                  <button class="button ghost small-button" onClick={() => undoApply(t().id)}>
                    Undo
                  </button>
                </Show>
              </>
            }
          >
            <button
              class="button primary small-button"
              disabled={!chosen().length}
              onClick={async () => {
                await applyReply(
                  t().id,
                  chosen().map((f) => f.path),
                )
                props.onApplied()
              }}
            >
              Apply {count(chosen().length)}
            </button>
          </Show>
        </div>
      </div>
    </Show>
  )
}

function FileReview(props: { file: FileChange; applied: boolean; included: boolean; onInclude: (yes: boolean) => void }) {
  const [open, setOpen] = createSignal(false)
  // Compared with the working copy as it was when the answer came; once applied they're the same.
  const [before] = createResource(
    () => !props.applied && props.file.path,
    async (path) => ({ text: await readFile(path).catch(() => undefined) }),
  )
  const stats = createMemo(() => before() && diffStats(before()!.text, props.file.content))
  const added = () => !props.applied && !!before() && before()!.text === undefined && !exists(props.file.path)
  return (
    <div class="file-review">
      <div class="file-review-head">
        <Show when={!props.applied}>
          <input type="checkbox" checked={props.included} aria-label={`Include ${props.file.path}`} onChange={(e) => props.onInclude(e.currentTarget.checked)} />
        </Show>
        <span class="file-path">{props.file.path}</span>
        <Show when={added()}>
          <span class="badge-new">new</span>
        </Show>
        <Show when={stats()}>
          {(s) => (
            <span class="small-text">
              <span class="plus">+{s().added}</span> <span class="minus">−{s().removed}</span>
            </span>
          )}
        </Show>
        <Show when={!props.applied && ws.target}>
          <button class="code-action" aria-expanded={open()} onClick={() => setOpen(!open())}>
            {open() ? "Hide" : "Diff"}
          </button>
        </Show>
      </div>
      <Show when={open() && !props.applied && before()}>{(b) => <DiffView before={b().text} after={props.file.content} />}</Show>
    </div>
  )
}
