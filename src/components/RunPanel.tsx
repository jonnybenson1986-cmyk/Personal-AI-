import { createEffect, createSignal, on, onCleanup, Show } from "solid-js"
import type { Block } from "../lib/proof"
import type { RunRecord } from "../lib/sandbox/report"
import { runProgram } from "../lib/toolrun"
import { MadeFiles } from "./Runs"
import { IconPlay, IconStop } from "./icons"

/** Runs a program from a reply on this device, in the sandbox, and shows what it does. */
export function RunPanel(props: { program: Block; onFix?: (told: string) => void }) {
  const [doing, setDoing] = createSignal<string>()
  const [result, setResult] = createSignal<{ record: RunRecord; told: string; broke?: string }>()
  let running: AbortController | undefined

  async function go() {
    running?.abort()
    const own = (running = new AbortController())
    setResult(undefined)
    setDoing("Starting")
    try {
      const r = await runProgram(props.program, { signal: own.signal, now: (text) => running === own && setDoing(text) })
      if (running === own) setResult({ record: r.record, told: r.told, broke: r.outcome.broke })
    } catch (e) {
      if (running === own && !own.signal.aborted) setResult({ record: { language: props.program.language, ok: false, ms: 0, output: "" }, told: "", broke: e instanceof Error ? e.message : String(e) })
    } finally {
      if (running === own) setDoing(undefined)
    }
  }
  createEffect(on(() => props.program.code, () => void go()))
  onCleanup(() => running?.abort())

  return (
    <div class="run-panel">
      <div class="run-bar">
        <Show
          when={doing()}
          fallback={
            <button class="button primary small-button" onClick={() => void go()}>
              <IconPlay /> Run again
            </button>
          }
        >
          <button class="button ghost small-button" onClick={() => { running?.abort(); setDoing(undefined) }}>
            <IconStop /> Stop
          </button>
          <span class="shimmer small-text" role="status">
            {doing()}…
          </span>
        </Show>
        <Show when={result() && !result()!.broke}>
          <span class={`small-text ${result()!.record.ok ? "run-ok" : "run-bad"}`} role="status">
            {result()!.record.ok ? "It worked" : "It had a problem"} · {(result()!.record.ms / 1000).toFixed(1)} s
          </span>
          <Show when={!result()!.record.ok && props.onFix}>
            <button class="button ghost small-button" onClick={() => props.onFix!(result()!.told)}>
              Fix with AI
            </button>
          </Show>
        </Show>
      </div>
      <Show when={result()?.broke}>
        <div class="notice error">It couldn't be run here: {result()!.broke}</div>
      </Show>
      <Show when={result() && !result()!.broke}>
        <pre class={result()!.record.ok ? "run-output" : "run-output bad"}>{result()!.record.output || "(It printed nothing.)"}</pre>
        <MadeFiles files={result()!.record.files ?? []} />
      </Show>
      <p class="muted small-text">Runs on this device in a sealed sandbox, with no internet and no access to the app.</p>
    </div>
  )
}
