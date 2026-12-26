import { For, Show } from "solid-js"
import { download, setCanvas } from "../lib/canvas"
import { isPicture, LANGUAGE_NAMES, type RunFile, type RunRecord } from "../lib/sandbox/report"
import { IconCheck, IconDownload, IconX } from "./icons"

const bytesOf = (data: string) => Uint8Array.from(atob(data), (c) => c.charCodeAt(0))
const size = (n: number) => (n < 1_000 ? `${n} B` : n < 1_000_000 ? `${Math.round(n / 1_000)} KB` : `${(n / 1_000_000).toFixed(1)} MB`)

/** Pictures and files that code made, to look at and keep. */
export function MadeFiles(props: { files: RunFile[] }) {
  const save = (f: RunFile) => download(f.name.split("/").pop()!, new Blob([bytesOf(f.data!)], { type: f.type }), f.type)
  const pictures = () => props.files.filter((f) => f.data && isPicture(f))
  const others = () => props.files.filter((f) => !pictures().includes(f))
  return (
    <>
      <For each={pictures()}>
        {(f) => (
          <figure class="made-picture">
            <img src={`data:${f.type};base64,${f.data}`} alt={f.name} />
            <figcaption>
              {f.name}
              <button class="button ghost small-button" onClick={() => save(f)}>
                <IconDownload /> Download
              </button>
            </figcaption>
          </figure>
        )}
      </For>
      <Show when={others().length}>
        <div class="made-files" role="group" aria-label="Files it made">
          <For each={others()}>
            {(f) => (
              <Show when={f.data} fallback={<span class="file-chip" title="Too big to keep with the chat">{f.name} · {size(f.size)}, too big to keep</span>}>
                <button class="file-chip" title={`Download ${f.name}`} onClick={() => save(f)}>
                  <IconDownload /> {f.name} · {size(f.size)}
                </button>
                <Show when={f.type === "text/html"}>
                  <button class="file-chip" onClick={() => setCanvas({ title: f.name, lang: "html", code: new TextDecoder().decode(bytesOf(f.data!)) })}>
                    Preview {f.name}
                  </button>
                </Show>
              </Show>
            )}
          </For>
        </div>
      </Show>
    </>
  )
}

const summary = (r: RunRecord) => `${LANGUAGE_NAMES[r.language]} · ${r.ok ? "worked" : "had a problem"} · ${(r.ms / 1000).toFixed(1)} s`

/** Code the AI ran on the way to its answer, with what it printed and made. */
export function Runs(props: { runs: RunRecord[] }) {
  // A file made again after a fix replaces the earlier one.
  const files = () => [...new Map(props.runs.flatMap((r) => r.files ?? []).map((f) => [f.name, f])).values()]
  return (
    <div class="runs">
      <details>
        <summary>{props.runs.length === 1 ? "Code it ran" : `Code it ran (${props.runs.length} times)`}</summary>
        <For each={props.runs}>
          {(r) => (
            <div class="run">
              <div class="run-head">
                <span class={r.ok ? "run-ok" : "run-bad"}>{r.ok ? <IconCheck /> : <IconX />}</span>
                {summary(r)}
              </div>
              <Show when={r.code}>
                <pre class="run-code">
                  <code>{r.code}</code>
                </pre>
              </Show>
              <Show when={r.output}>
                <pre class={r.ok ? "run-output" : "run-output bad"} aria-label="What it printed">
                  {r.output}
                </pre>
              </Show>
            </div>
          )}
        </For>
      </details>
      <Show when={files().length}>
        <MadeFiles files={files()} />
      </Show>
    </div>
  )
}
