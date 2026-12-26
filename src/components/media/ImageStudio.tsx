import { createMemo, createResource, createSignal, For, type JSX, onMount, Show } from "solid-js"
import { createImages, making, mediaBlob, type MediaItem, restoreGallery } from "../../lib/gallery"
import { loadImageModels, priceLines, toReference } from "../../lib/media-ai"
import { creators, defaultImageModel, dollars, imagePrice, STYLES } from "../../lib/mediaspec"
import { reason } from "../../lib/openrouter"
import { paidModels } from "../../lib/providers"
import { settings } from "../../lib/store"
import { setView } from "../../lib/view"
import { Enhance } from "../Enhance"
import { IconMenu, IconPen, IconSparkle, IconVideo } from "../icons"
import { Choice, MediaModel, NeedsPaid, PictureSlot, useMediaModel } from "./controls"
import { MediaGallery } from "./MediaGallery"
import { startVideoFrom } from "./handoff"

const COMMON = ["1:1", "4:5", "3:4", "2:3", "9:16", "5:4", "4:3", "3:2", "16:9", "21:9"]
const EXAMPLES = ["A cosy bookshop on a rainy evening, warm light in the window", "A logo-style fox made of folded paper", "A bowl of ramen, steam rising, seen from above"]

/** Makes pictures from words, and keeps every one made. */
export default function ImageStudio(props: { onMenu: () => void; switcher: JSX.Element; onEdit: (picture: Blob, name: string) => void }) {
  const [prompt, setPrompt] = createSignal("")
  const [style, setStyle] = createSignal<string>()
  const [avoid, setAvoid] = createSignal("")
  const [aspect, setAspect] = createSignal<string>()
  const [resolution, setResolution] = createSignal<string>()
  const [quality, setQuality] = createSignal<string>()
  const [count, setCount] = createSignal<number>(1)
  const [transparent, setTransparent] = createSignal(false)
  const [seed, setSeed] = createSignal("")
  const [references, setReferences] = createSignal<Blob[]>([])
  const [error, setError] = createSignal<string>()
  // Reloads when paid models are unlocked or locked on this device.
  const [all] = createResource(() => String(paidModels(settings)), loadImageModels)
  const models = createMemo(() => (all.error ? [] : creators(all() ?? [])))
  const model = useMediaModel("image", models, defaultImageModel)
  const [lines] = createResource(() => (model()?.free ? undefined : model()?.id), (id) => priceLines(id).catch(() => []))
  const cost = () => {
    const each = model() && !lines.loading && !lines.error ? imagePrice(model()!.id, lines() ?? [], { resolution: resolution(), quality: quality() }) : undefined
    return each === undefined ? undefined : each * count()
  }
  const aspects = () => COMMON.filter((a) => model()?.aspects.includes(a))
  onMount(() => void restoreGallery())

  async function create() {
    const m = model()
    if (!m || !prompt().trim()) return
    setError(undefined)
    try {
      const refs = m.refs.most ? await Promise.all(references().slice(0, m.refs.most).map((b) => toReference(b))) : []
      void createImages(m, {
        prompt: prompt().trim(),
        style: style(),
        avoid: avoid(),
        aspect: aspect(),
        resolution: resolution(),
        quality: quality(),
        transparent: transparent(),
        count: count(),
        ...(seed().trim() && Number.isInteger(Number(seed())) ? { seed: Number(seed()) } : {}),
        ...(refs.length ? { references: refs } : {}),
      })
    } catch (e) {
      setError(reason(e))
    }
  }

  function reuse(i: MediaItem) {
    setPrompt(i.prompt)
    setStyle(i.options.style)
    setAvoid(i.options.avoid ?? "")
    setAspect(i.options.aspect)
    setResolution(i.options.resolution)
    setQuality(i.options.quality)
    setTransparent(!!i.options.transparent)
    setSeed(i.options.seed === undefined ? "" : String(i.options.seed))
    document.querySelector(".studio")?.scrollTo({ top: 0, behavior: "smooth" })
  }

  return (
    <div class="tool-view">
      <header class="topbar tool-top">
        <button class="icon-button mobile-only" aria-label="Open sidebar" onClick={props.onMenu}>
          <IconMenu />
        </button>
        <strong class="tool-title">Images</strong>
        {props.switcher}
      </header>
      <div class="tool-body studio">
        <Show when={!all.loading && !all.error && !models().length}>
          <NeedsPaid title="Make a picture">Every picture model on OpenRouter is paid at the moment (most pictures cost $0.02 to $0.15). Editing photos yourself is free: choose Edit above.</NeedsPaid>
        </Show>
        <Show when={all.error}>
          <div class="notice error">Couldn't load the picture models. Check your connection and reopen this screen.</div>
        </Show>
        <Show when={model()}>
          {(m) => (
            <section class="ai-box ask">
              <textarea
                class="text-input"
                rows={3}
                aria-label="Describe the picture"
                placeholder="Describe the picture you want…"
                value={prompt()}
                onInput={(e) => setPrompt(e.currentTarget.value)}
                onKeyDown={(e) => e.key === "Enter" && (e.metaKey || e.ctrlKey) && void create()}
              />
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
                <Enhance kind="image" text={prompt()} onText={setPrompt} onError={setError} />
              </div>
              <Choice label="Style" auto="None" value={style()} options={STYLES.map((s) => ({ value: s.id, label: s.label }))} onChange={setStyle} />
              <Show when={aspects().length}>
                <Choice label="Shape" auto="Auto" value={aspect()} options={aspects().map((a) => ({ value: a }))} onChange={setAspect} />
              </Show>
              <Choice label="How many" value={count()} options={[1, 2, 3, 4].map((n) => ({ value: n }))} onChange={(n) => setCount(n ?? 1)} />
              <details class="more-options">
                <summary>More options</summary>
                <MediaModel label="Model" use="image" models={models()} />
                <Show when={m().resolutions.length > 1}>
                  <Choice label="Size" auto="Auto" value={resolution()} options={m().resolutions.map((r) => ({ value: r }))} onChange={setResolution} />
                </Show>
                <Show when={m().qualities.length}>
                  <Choice label="Quality" value={quality() ?? (m().qualities.includes("auto") ? "auto" : undefined)} auto={m().qualities.includes("auto") ? undefined : "Auto"} options={m().qualities.map((q) => ({ value: q }))} onChange={setQuality} />
                </Show>
                <label class="choice">
                  <span class="choice-label">Leave out</span>
                  <input class="text-input" placeholder="e.g. text, people, clutter" value={avoid()} onInput={(e) => setAvoid(e.currentTarget.value)} />
                </label>
                <Show when={m().refs.most}>
                  <div class="choice">
                    <span class="choice-label">Work from</span>
                    <div class="picture-slots">
                      <For each={references()}>
                        {(b, i) => (
                          <PictureSlot label={`Picture ${i() + 1}`} value={b} onError={setError} onChange={(next) => setReferences((l) => (next ? l.map((x, n) => (n === i() ? next : x)) : l.filter((_, n) => n !== i())))} />
                        )}
                      </For>
                      <Show when={references().length < Math.min(4, m().refs.most)}>
                        <PictureSlot label="Add a picture" value={undefined} onError={setError} onChange={(b) => b && setReferences((l) => [...l, b])} />
                      </Show>
                    </div>
                  </div>
                </Show>
                <Show when={m().transparent}>
                  <label class="small-text">
                    <input type="checkbox" checked={transparent()} onChange={(e) => setTransparent(e.currentTarget.checked)} /> See-through background
                  </label>
                </Show>
                <Show when={m().seed}>
                  <label class="choice">
                    <span class="choice-label">Seed</span>
                    <input class="text-input" inputmode="numeric" placeholder="A number, to get similar results again" value={seed()} onInput={(e) => setSeed(e.currentTarget.value.replace(/\D/g, "").slice(0, 9))} />
                  </label>
                </Show>
              </details>
              <Show when={error()}>
                <div class="notice error">{error()}</div>
              </Show>
              <div class="ai-row">
                <button class="button primary" disabled={!prompt().trim()} onClick={() => void create()}>
                  <IconSparkle /> Create {count() > 1 ? `${count()} pictures` : "picture"}
                </button>
                <span class="small-text muted">
                  {m().name} · {m().free ? "free" : cost() !== undefined ? `about ${dollars(cost()!)}` : "price depends on size"}
                </span>
              </div>
              <Show when={making("image") && !references().length}>
                <p class="small-text muted">You can close the app: pictures being made are collected when you're back.</p>
              </Show>
            </section>
          )}
        </Show>
        <MediaGallery
          kind="image"
          onReuse={reuse}
          actions={(i, close) => (
            <>
              <Show when={i.type !== "image/svg+xml"}>
                <button
                  class="button ghost"
                  onClick={async () => {
                    const blob = await mediaBlob(i.id)
                    close()
                    if (blob) props.onEdit(blob, i.prompt.slice(0, 40) || "picture")
                  }}
                >
                  <IconPen /> Edit
                </button>
                <button
                  class="button ghost"
                  onClick={async () => {
                    startVideoFrom(await mediaBlob(i.id))
                    close()
                    setView("video")
                  }}
                >
                  <IconVideo /> Make a video
                </button>
              </Show>
            </>
          )}
        />
      </div>
    </div>
  )
}
