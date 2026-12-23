import { createResource, createSignal, For, type JSX, onCleanup, onMount, Show } from "solid-js"
import { download } from "../../lib/canvas"
import { active, checkAgain, items, mediaBlob, type MediaItem, removeMedia } from "../../lib/gallery"
import { dollars } from "../../lib/mediaspec"
import { Modal } from "../Dialogs"
import { IconCopy, IconDownload, IconPlay, IconRefresh, IconTrash } from "../icons"

const EXTENSION: Record<string, string> = { "image/jpeg": "jpg", "image/webp": "webp", "image/svg+xml": "svg", "image/gif": "gif", "video/webm": "webm", "video/quicktime": "mov", "video/mp4": "mp4" }

export function fileName(i: MediaItem) {
  const base = i.prompt.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 48).replace(/^-|-$/g, "")
  return `${base || i.kind}.${EXTENSION[i.type ?? ""] ?? (i.kind === "video" ? "mp4" : "png")}`
}

const since = (at: number, now: number) => {
  const s = Math.max(0, Math.round((now - at) / 1000))
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`
}

/** Everything made so far, newest first, including what's still being made. */
export function MediaGallery(props: { kind: MediaItem["kind"]; actions?: (i: MediaItem, close: () => void) => JSX.Element; onReuse: (i: MediaItem) => void }) {
  const [openId, setOpenId] = createSignal<string>()
  const [now, setNow] = createSignal(Date.now())
  const list = () => items(props.kind)
  const open = () => list().find((i) => i.id === openId() && i.status === "done")
  onMount(() => {
    const timer = setInterval(() => list().some(active) && setNow(Date.now()), 1000)
    onCleanup(() => clearInterval(timer))
  })
  const label = (i: MediaItem) => (i.status === "starting" ? "Starting…" : i.status === "saving" ? "Saving…" : props.kind === "video" ? "Making the video…" : "Making the picture…")
  return (
    <Show when={list().length}>
      <section class="media-section">
        <h3 class="omni-h">Your {props.kind === "video" ? "videos" : "pictures"}</h3>
        <div class="media-grid">
          <For each={list()}>
            {(i) => (
              <Show
                when={i.status === "done"}
                fallback={
                  <div class={`media-tile pending ${i.status}`} role="status">
                    <Show
                      when={active(i)}
                      fallback={
                        <>
                          <p class="small-text">{i.error}</p>
                          <div class="tool-actions">
                            <Show when={i.job}>
                              <button class="button ghost small-button" onClick={() => checkAgain(i.id)}>
                                <IconRefresh /> Check again
                              </button>
                            </Show>
                            <button class="button ghost small-button" onClick={() => props.onReuse(i)}>
                              Edit & retry
                            </button>
                            <button class="icon-button small" aria-label="Remove" title="Remove" onClick={() => void removeMedia(i.id)}>
                              <IconTrash />
                            </button>
                          </div>
                        </>
                      }
                    >
                      <span class="small-text shimmer">{label(i)}</span>
                      <div class={`progress ${i.progress === undefined ? "unknown" : ""}`} role="progressbar" aria-label={label(i)} aria-valuenow={i.progress === undefined ? undefined : Math.round(i.progress * 100)}>
                        <span style={i.progress === undefined ? undefined : { width: `${i.progress * 100}%` }} />
                      </div>
                      <span class="small-text muted">
                        {since(i.at, now())}
                        {props.kind === "video" && i.status === "working" ? " · usually 1 to 5 minutes" : ""}
                      </span>
                      <span class="small-text muted media-prompt">{i.prompt}</span>
                    </Show>
                  </div>
                }
              >
                <button class="media-tile" onClick={() => setOpenId(i.id)} aria-label={`Open: ${i.prompt.slice(0, 80) || i.kind}`}>
                  <Show when={i.thumb} fallback={<span class="small-text muted media-prompt">{i.prompt || i.kind}</span>}>
                    <img src={i.thumb} alt="" loading="lazy" />
                  </Show>
                  <Show when={i.kind === "video"}>
                    <span class="media-play">
                      <IconPlay /> {i.seconds ? `${i.seconds}s` : ""}
                    </span>
                  </Show>
                </button>
              </Show>
            )}
          </For>
        </div>
      </section>
      <Show when={open()}>{(i) => <Viewer item={i()} onClose={() => setOpenId(undefined)} actions={props.actions} onReuse={props.onReuse} />}</Show>
    </Show>
  )
}

function Viewer(props: { item: MediaItem; onClose: () => void; actions?: (i: MediaItem, close: () => void) => JSX.Element; onReuse: (i: MediaItem) => void }) {
  const [blob] = createResource(() => props.item.id, mediaBlob)
  const [broken, setBroken] = createSignal(false)
  // The address is made once per file and let go when the viewer closes.
  let url: string | undefined
  const src = () => (blob() ? (url ??= URL.createObjectURL(blob()!)) : undefined)
  onCleanup(() => url && URL.revokeObjectURL(url))
  const facts = () =>
    [
      props.item.modelName,
      props.item.width && `${props.item.width} × ${props.item.height}`,
      props.item.seconds && `${props.item.seconds} seconds`,
      props.item.size && `${(props.item.size / 1e6).toFixed(1)} MB`,
      props.item.cost !== undefined && dollars(props.item.cost),
      new Date(props.item.at).toLocaleString(),
    ]
      .filter(Boolean)
      .join(" · ")
  return (
    <Modal title={props.item.kind === "video" ? "Video" : "Picture"} onClose={props.onClose} wide>
      <Show when={!blob.loading && !blob()}>
        <p class="notice error">The file is no longer on this device.</p>
      </Show>
      <Show when={src()}>
        <Show when={props.item.kind === "video"} fallback={<img class="media-full" src={src()} alt={props.item.prompt} />}>
          <video class="media-full" src={src()} poster={props.item.thumb} controls loop playsinline onError={() => setBroken(true)} />
        </Show>
      </Show>
      <Show when={broken()}>
        <p class="notice">This browser can't play this kind of video ({props.item.type}). Download it and open it in a video player.</p>
      </Show>
      <Show when={props.item.prompt}>
        <p class="media-caption">{props.item.prompt}</p>
      </Show>
      <p class="small-text muted">{facts()}</p>
      <div class="tool-actions">
        <button class="button primary" disabled={!blob()} onClick={() => download(fileName(props.item), blob()!)}>
          <IconDownload /> Download
        </button>
        {props.actions?.(props.item, props.onClose)}
        <button
          class="button ghost"
          onClick={() => {
            props.onReuse(props.item)
            props.onClose()
          }}
        >
          <IconRefresh /> Use these settings
        </button>
        <button class="button ghost" onClick={() => void navigator.clipboard?.writeText(props.item.prompt)}>
          <IconCopy /> Copy prompt
        </button>
        <button
          class="button ghost danger"
          onClick={() => {
            if (!confirm("Delete this from this device?")) return
            props.onClose()
            void removeMedia(props.item.id)
          }}
        >
          <IconTrash /> Delete
        </button>
      </div>
    </Modal>
  )
}
