import { createEffect, createMemo, createResource, createSignal, For, onMount, Show } from "solid-js"
import { createVideo, lastFrame, making, mediaBlob, type MediaItem, restoreGallery } from "../../lib/gallery"
import { loadVideoModels, toReference } from "../../lib/media-ai"
import { defaultVideoModel, dollars, STYLES, videoPrice } from "../../lib/mediaspec"
import { reason } from "../../lib/openrouter"
import { paidModels } from "../../lib/providers"
import { settings } from "../../lib/store"
import { Enhance } from "../Enhance"
import { IconMenu, IconPlay, IconVideo } from "../icons"
import { Choice, MediaModel, NeedsPaid, PictureSlot, useMediaModel } from "./controls"
import { takeVideoStart } from "./handoff"
import { MediaGallery } from "./MediaGallery"

const EXAMPLES = ["A paper boat drifting down a rainy street, camera following close behind", "Slow push-in on a steaming cup of coffee by a window at dawn", "A drone shot rising over a misty pine forest at sunrise"]
/** Worth asking about before spending it. */
const DEAR = 1

/** Makes short videos from words or a picture, follows them while they're made, and keeps them. */
export default function VideoStudio(props: { onMenu: () => void }) {
  const [prompt, setPrompt] = createSignal("")
  const [style, setStyle] = createSignal<string>()
  const [avoid, setAvoid] = createSignal("")
  const [duration, setDuration] = createSignal<number>()
  const [resolution, setResolution] = createSignal<string>()
  const [aspect, setAspect] = createSignal<string>("16:9")
  const [sound, setSound] = createSignal(true)
  const [first, setFirst] = createSignal<Blob>()
  const [last, setLast] = createSignal<Blob>()
  const [error, setError] = createSignal<string>()
  const [sending, setSending] = createSignal(false)
  const [models] = createResource(() => String(paidModels(settings)), loadVideoModels)
  const list = createMemo(() => (models.error ? [] : (models() ?? [])))
  const model = useMediaModel("video", list, defaultVideoModel)

  // Settings the chosen model doesn't have go to its nearest one, so nothing is refused.
  createEffect(() => {
    const m = model()
    if (!m) return
    const d = duration()
    if (m.durations.length && (d === undefined || !m.durations.includes(d))) setDuration(m.durations.reduce((a, b) => (Math.abs(b - (d ?? 5)) < Math.abs(a - (d ?? 5)) ? b : a)))
    if (!m.resolutions.includes(resolution() ?? "")) setResolution(m.resolutions.includes("720p") ? "720p" : m.resolutions[0])
    if (m.aspects.length && !m.aspects.includes(aspect() ?? "")) setAspect(m.aspects[0])
  })

  onMount(() => {
    void restoreGallery()
    const start = takeVideoStart()
    if (start) setFirst(start)
  })

  const cost = () => {
    const m = model()
    return m && videoPrice(m, { duration: duration(), resolution: resolution(), aspect: aspect(), audio: sound(), first: first() && m.firstFrame ? "x" : undefined })
  }
  /** A slider's worth of choices as a few buttons. */
  const lengths = () => {
    const all = model()?.durations ?? []
    if (all.length <= 6) return all
    const wanted = [4, 5, 8, 10, 15, 20, 30].filter((d) => all.includes(d))
    return [...new Set([...wanted, ...(duration() ? [duration()!] : [])])].sort((a, b) => a - b)
  }
  const missing = () => (model()?.needsPicture && !first() ? "This model needs a picture to start from." : undefined)

  async function create() {
    const m = model()
    if (!m || !prompt().trim() || missing() || sending()) return
    const price = cost()
    if (price !== undefined && price >= DEAR && !confirm(`This video costs about ${dollars(price)}. Make it?`)) return
    setSending(true)
    setError(undefined)
    try {
      const frame = async (b: Blob | undefined, allowed: boolean) => (b && allowed ? await toReference(b, 1920) : undefined)
      void createVideo(m, {
        prompt: prompt().trim(),
        style: style(),
        avoid: avoid(),
        duration: duration(),
        resolution: resolution(),
        aspect: aspect(),
        audio: sound(),
        first: await frame(first(), m.firstFrame),
        last: await frame(last(), m.lastFrame),
      })
    } catch (e) {
      setError(reason(e))
    } finally {
      setSending(false)
    }
  }

  function reuse(i: MediaItem) {
    setPrompt(i.prompt)
    setStyle(i.options.style)
    setAvoid(i.options.avoid ?? "")
    setDuration(i.options.duration)
    setResolution(i.options.resolution)
    if (i.options.aspect) setAspect(i.options.aspect)
    setSound(i.options.audio !== false)
    toTop()
  }
  const toTop = () => document.querySelector(".studio")?.scrollTo({ top: 0, behavior: "smooth" })

  return (
    <div class="tool-view">
      <header class="topbar tool-top">
        <button class="icon-button mobile-only" aria-label="Open sidebar" onClick={props.onMenu}>
          <IconMenu />
        </button>
        <strong class="tool-title">Video</strong>
      </header>
      <div class="tool-body studio">
        <Show when={!models.loading && !models.error && !list().length}>
          <NeedsPaid title="Make a video">Making videos uses OpenRouter's video models, which are all paid: from a few cents to a few dollars for a short clip, shown before you start.</NeedsPaid>
        </Show>
        <Show when={models.error}>
          <div class="notice error">Couldn't load the video models. Check your connection and reopen this screen.</div>
        </Show>
        <Show when={model()}>
          {(m) => (
            <section class="ai-box ask">
              <textarea class="text-input" rows={3} aria-label="Describe the video" placeholder="Describe one short scene: what's in it, what moves, and how the camera moves…" value={prompt()} onInput={(e) => setPrompt(e.currentTarget.value)} />
              <Show when={!prompt()}>
                <div class="chips">
                  <For each={EXAMPLES}>
                    {(x) => (
                      <button class="suggestion-chip" onClick={() => setPrompt(x)}>
                        {x}
                      </button>
                    )}
                  </For>
                </div>
              </Show>
              <div class="ai-row">
                <Enhance kind="video" text={prompt()} onText={setPrompt} onError={setError} />
              </div>
              <Show when={m().firstFrame}>
                <div class="choice">
                  <span class="choice-label">Pictures</span>
                  <div class="picture-slots">
                    <PictureSlot label="Start from a picture" value={first()} onChange={setFirst} onError={setError} />
                    <Show when={m().lastFrame && first()}>
                      <PictureSlot label="End on a picture" value={last()} onChange={setLast} onError={setError} />
                    </Show>
                  </div>
                </div>
              </Show>
              <Show when={lengths().length}>
                <Choice label="Length" value={duration()} options={lengths().map((d) => ({ value: d, label: `${d}s` }))} onChange={setDuration} />
              </Show>
              <Show when={m().aspects.length && !(first() && m().firstFrame)} fallback={<Show when={first()}><p class="small-text muted">The video takes the picture's shape.</p></Show>}>
                <Choice label="Shape" value={aspect()} options={m().aspects.map((a) => ({ value: a }))} onChange={(a) => setAspect(a ?? "16:9")} />
              </Show>
              <Show when={m().audio}>
                <label class="small-text">
                  <input type="checkbox" checked={sound()} onChange={(e) => setSound(e.currentTarget.checked)} /> With sound
                </label>
              </Show>
              <details class="more-options">
                <summary>More options</summary>
                <MediaModel label="Model" use="video" models={list()} />
                <Choice label="Size" value={resolution()} options={m().resolutions.map((r) => ({ value: r }))} onChange={setResolution} />
                <Choice label="Style" auto="None" value={style()} options={STYLES.map((s) => ({ value: s.id, label: s.label }))} onChange={setStyle} />
                <label class="choice">
                  <span class="choice-label">Leave out</span>
                  <input class="text-input" placeholder="e.g. text, camera shake" value={avoid()} onInput={(e) => setAvoid(e.currentTarget.value)} />
                </label>
              </details>
              <Show when={error()}>
                <div class="notice error">{error()}</div>
              </Show>
              <Show when={missing()}>
                <p class="small-text muted">{missing()}</p>
              </Show>
              <div class="ai-row">
                <button class="button primary" disabled={!prompt().trim() || !!missing() || sending()} onClick={() => void create()}>
                  <IconVideo /> Create video
                </button>
                <span class="small-text muted">
                  {m().name} · {m().free ? "free" : cost() !== undefined ? `about ${dollars(cost()!)}` : "price depends on length and size"}
                </span>
              </div>
              <Show when={making("video")}>
                <p class="small-text muted">You can close the app: videos being made are collected when you're back (within a day).</p>
              </Show>
            </section>
          )}
        </Show>
        <MediaGallery
          kind="video"
          onReuse={reuse}
          actions={(i, close) => (
            <button
              class="button ghost"
              title="Starts a new video from this one's last frame"
              onClick={async () => {
                setError(undefined)
                try {
                  const blob = await mediaBlob(i.id)
                  if (!blob) throw new Error("The file is no longer on this device.")
                  setFirst(await lastFrame(blob))
                  setPrompt("")
                } catch (e) {
                  setError(reason(e))
                }
                close()
                toTop()
              }}
            >
              <IconPlay /> Continue this scene
            </button>
          )}
        />
      </div>
    </div>
  )
}
