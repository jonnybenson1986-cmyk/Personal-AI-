import { createMemo, createSignal, For, Show } from "solid-js"
import { download, openPage } from "../lib/canvas"
import { changed, editsIn, firstPage, patchOf, projectAfter, projectName, apply } from "../lib/project"
import type { Conversation, Reply } from "../lib/types"
import { DiffView } from "./DiffView"
import { IconDownload, IconFolder, IconPlay } from "./icons"

/** Under a reply that wrote files: each change, and the whole project to preview, download or keep. */
export function ProjectCard(props: { conv: Conversation; turnId: string; reply: Reply }) {
  const edits = createMemo(() => (props.reply.status === "streaming" ? (props.reply.files ?? []) : editsIn(props.reply)))
  const before = createMemo(() => {
    if (!edits().length) return {}
    const at = props.conv.turns.findIndex((t) => t.id === props.turnId)
    return projectAfter(props.conv.turns.slice(0, at), props.reply.model)
  })
  const files = createMemo(() => apply(before(), edits()))
  const changes = createMemo(() => changed(before(), edits()))
  const page = () => firstPage(files())
  const name = () => projectName(files(), props.conv.title)
  const total = () => Object.keys(files()).length
  const [open, setOpen] = createSignal<string>()
  const [said, setSaid] = createSignal<string>()
  const tell = (text: string) => {
    setSaid(text)
    setTimeout(() => setSaid(undefined), 4_000)
  }

  async function zip() {
    const { strToU8, zipSync } = await import("fflate")
    const root = name()
    const bytes = zipSync(Object.fromEntries(Object.entries(files()).map(([p, t]) => [`${root}/${p}`, strToU8(t)])), { level: 6 }) as Uint8Array<ArrayBuffer>
    download(`${root}.zip`, new Blob([bytes], { type: "application/zip" }), "application/zip")
  }

  async function keep() {
    const { cw, restoreCowork, writeText } = await import("../lib/coworkspace")
    await restoreCowork()
    // A folder of its own, so nothing already there is replaced.
    const taken = new Set(cw.files.map((f) => f.path.split("/")[0]))
    let folder = name()
    for (let n = 2; taken.has(folder); n++) folder = `${name()} (${n})`
    for (const [p, t] of Object.entries(files())) writeText(`${folder}/${p}`, t)
    tell(`Saved to Cowork, in ${folder}`)
  }

  return (
    <Show when={changes().length}>
      <div class="project-card" role="group" aria-label="Project files">
        <div class="project-head">
          <IconFolder />
          <strong>
            {changes().length} file{changes().length === 1 ? "" : "s"} {props.reply.status === "streaming" ? "so far" : "written"}
          </strong>
          <Show when={total() > changes().length}>
            <span class="muted small-text">{total()} in the project</span>
          </Show>
        </div>
        <ul class="project-files">
          <For each={changes()}>
            {(c) => (
              <li>
                <button class="project-file" aria-expanded={open() === c.path} onClick={() => setOpen(open() === c.path ? undefined : c.path)}>
                  <span class="file-path">{c.path}</span>
                  <span class="small-text">
                    <Show when={c.after !== undefined} fallback={<span class="minus">removed</span>}>
                      <Show when={c.before === undefined}>
                        <span class="badge-new">new </span>
                      </Show>
                      <span class="plus">+{c.added}</span> <span class="minus">−{c.removed}</span>
                    </Show>
                  </span>
                </button>
                <Show when={open() === c.path}>
                  <div class="project-diff">
                    <DiffView before={c.before} after={c.after} />
                  </div>
                </Show>
              </li>
            )}
          </For>
        </ul>
        <Show when={props.reply.status !== "streaming"}>
          <div class="project-actions">
            <Show when={page()}>
              <button class="button primary small-button" onClick={() => void openPage(files(), page()!)}>
                <IconPlay /> Preview
              </button>
            </Show>
            <button class="button ghost small-button" onClick={() => void zip()}>
              <IconDownload /> Download ZIP
            </button>
            <button class="button ghost small-button" title="The changes in this reply, as a file for git apply" onClick={() => download(`${name()}.patch`, patchOf(changes()), "text/x-patch")}>
              Changes (.patch)
            </button>
            <button class="button ghost small-button" onClick={() => void keep()}>
              Save to Cowork
            </button>
            <Show when={said()}>
              <span class="small-text run-ok" role="status">
                {said()}
              </span>
            </Show>
          </div>
        </Show>
      </div>
    </Show>
  )
}
