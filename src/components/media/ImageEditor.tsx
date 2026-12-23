import { createEffect, createMemo, createResource, createSignal, For, type JSX, onCleanup, onMount, Show } from "solid-js"
import { del, get, set } from "idb-keyval"
import { download } from "../../lib/canvas"
import {
  type Adjust,
  AI_ADJUST_PROMPT,
  applyColor,
  applyVignette,
  aspectCrop,
  blendMasked,
  boxBlur,
  type Crop,
  clampCrop,
  enlargedSize,
  type Turn,
  turnCrop,
  turnGeometry,
  turnPoint,
  FULL,
  NEUTRAL,
  outputSize,
  parseAdjust,
  PRESETS,
  RANGES,
  sameShape,
  sharpen,
} from "../../lib/imageops"
import { ask, editPicture, loadImageModels, toReference } from "../../lib/media-ai"
import { defaultImageModel, editors, isBackgroundRemover } from "../../lib/mediaspec"
import { reason } from "../../lib/openrouter"
import { paidModels } from "../../lib/providers"
import { settings } from "../../lib/store"
import { MediaModel, NeedsPaid, useMediaModel } from "./controls"
import { IconCamera, IconCrop, IconFlip, IconImage, IconMenu, IconPen, IconRedo, IconRotate, IconSparkle, IconText, IconUndo } from "../icons"

type Mark =
  | { kind: "stroke"; color: string; size: number; points: [number, number][] }
  | { kind: "text"; color: string; size: number; x: number; y: number; text: string }

interface Doc {
  src: Blob
  adjust: Adjust
  rotate: number
  flipH: boolean
  flipV: boolean
  crop: Crop
  /** Positions and sizes are fractions of the final (cropped) image. */
  marks: Mark[]
}

type Tab = "adjust" | "filters" | "crop" | "draw" | "text" | "retouch" | "ai"

const SAVE_KEY = "image:last"
const PREVIEW_SIDE = 1400
const ADJUST_LABELS: [keyof Adjust, string][] = [
  ["brightness", "Brightness"],
  ["contrast", "Contrast"],
  ["saturation", "Saturation"],
  ["warmth", "Warmth"],
  ["hue", "Hue"],
  ["grayscale", "Black & white"],
  ["sepia", "Sepia"],
  ["vignette", "Vignette"],
  ["blur", "Blur"],
]
const ASPECTS: [string, number | undefined][] = [
  ["Free", undefined],
  ["Square", 1],
  ["4:5", 4 / 5],
  ["3:2", 3 / 2],
  ["16:9", 16 / 9],
  ["9:16", 9 / 16],
]

const bitmaps = new WeakMap<Blob, Promise<ImageBitmap>>()
const bitmapOf = (b: Blob) => {
  if (!bitmaps.has(b)) bitmaps.set(b, createImageBitmap(b))
  return bitmaps.get(b)!
}

/** Draws the edited image: rotation/flip, crop, colour, vignette, blur, then drawings and text. */
async function render(doc: Doc, maxSide: number, opts: { full?: boolean } = {}) {
  const bmp = await bitmapOf(doc.src)
  const crop = opts.full ? FULL : doc.crop
  const size = outputSize(bmp.width, bmp.height, doc.rotate, crop, maxSide)
  const canvas = document.createElement("canvas")
  canvas.width = size.width
  canvas.height = size.height
  const g = canvas.getContext("2d", { willReadFrequently: true })!
  const k = size.width / (size.rotatedWidth * crop.w)
  g.save()
  g.scale(k, k)
  g.translate(-crop.x * size.rotatedWidth, -crop.y * size.rotatedHeight)
  g.translate(size.rotatedWidth / 2, size.rotatedHeight / 2)
  // Flips act on the picture as you see it, after rotating.
  g.scale(doc.flipH ? -1 : 1, doc.flipV ? -1 : 1)
  g.rotate((doc.rotate * Math.PI) / 180)
  g.drawImage(bmp, -bmp.width / 2, -bmp.height / 2)
  g.restore()
  const a = doc.adjust
  if (JSON.stringify(a) !== JSON.stringify(NEUTRAL)) {
    const img = g.getImageData(0, 0, size.width, size.height)
    applyColor(img.data, a)
    applyVignette(img.data, size.width, size.height, a.vignette)
    const data = a.blur ? boxBlur(img.data, size.width, size.height, (a.blur * Math.max(size.width, size.height)) / 1200) : img.data
    g.putImageData(new ImageData(data as Uint8ClampedArray<ArrayBuffer>, size.width, size.height), 0, 0)
  }
  if (!opts.full) drawMarks(g, doc.marks, size.width, size.height)
  return canvas
}

function drawMarks(g: CanvasRenderingContext2D, marks: Mark[], w: number, h: number) {
  for (const m of marks) {
    if (m.kind === "stroke") {
      g.strokeStyle = m.color
      g.lineWidth = Math.max(1, m.size * w)
      g.lineCap = "round"
      g.lineJoin = "round"
      g.beginPath()
      m.points.forEach(([x, y], i) => (i ? g.lineTo(x * w, y * h) : g.moveTo(x * w, y * h)))
      if (m.points.length === 1) g.lineTo(m.points[0][0] * w + 0.1, m.points[0][1] * h)
      g.stroke()
    } else {
      const px = Math.max(8, m.size * w)
      g.font = `700 ${px}px ui-sans-serif, system-ui, sans-serif`
      g.textAlign = "center"
      g.textBaseline = "middle"
      g.lineWidth = px / 8
      g.strokeStyle = m.color === "#ffffff" ? "rgba(0,0,0,0.55)" : "rgba(255,255,255,0.7)"
      g.strokeText(m.text, m.x * w, m.y * h)
      g.fillStyle = m.color
      g.fillText(m.text, m.x * w, m.y * h)
    }
  }
}

/** Turns or flips the picture, keeping the crop and drawings on the same part of it. */
function turnDoc(d: Doc, turn: Turn): Doc {
  return {
    ...d,
    ...turnGeometry(d, turn),
    crop: turnCrop(d.crop, turn),
    marks: d.marks.map((m): Mark => (m.kind === "stroke" ? { ...m, points: m.points.map((p) => turnPoint(p, turn)) } : { ...m, ...pointXY(turnPoint([m.x, m.y], turn)) })),
  }
}
const pointXY = ([x, y]: [number, number]) => ({ x, y })

const toBlob = (c: HTMLCanvasElement, type = "image/png", quality = 0.92) =>
  new Promise<Blob>((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error("The picture is too large for this device. Pick a smaller size."))), type, quality))

const canvasOf = (width: number, height: number) => {
  const c = document.createElement("canvas")
  c.width = width
  c.height = height
  return [c, c.getContext("2d", { willReadFrequently: true })!] as const
}

type Brush = { size: number; points: [number, number][] }[]
const MARK = "#ff00ff"

function paintBrush(g: CanvasRenderingContext2D, brush: Brush, w: number, h: number) {
  drawMarks(
    g,
    brush.map((b) => ({ kind: "stroke", color: MARK, ...b })),
    w,
    h,
  )
}

/** Enlarges in steps of at most double, which keeps more detail than one jump, then sharpens. */
function enlarge(source: HTMLCanvasElement, times: number) {
  const size = enlargedSize(source.width, source.height, times)
  let from = source
  while (from.width < size.width) {
    const [next, g] = canvasOf(Math.min(size.width, from.width * 2), Math.min(size.height, from.height * 2))
    g.imageSmoothingQuality = "high"
    g.drawImage(from, 0, 0, next.width, next.height)
    from = next
  }
  if (from === source) return source
  const g = from.getContext("2d")!
  const img = g.getImageData(0, 0, from.width, from.height)
  g.putImageData(new ImageData(sharpen(img.data, from.width, from.height) as Uint8ClampedArray<ArrayBuffer>, from.width, from.height), 0, 0)
  return from
}

export default function ImageEditor(props: { onMenu: () => void; switcher: JSX.Element; picture?: { blob: Blob; name: string }; onPicture?: () => void }) {
  const [doc, setDoc] = createSignal<Doc>()
  const [name, setName] = createSignal("photo")
  const [past, setPast] = createSignal<Doc[]>([])
  const [future, setFuture] = createSignal<Doc[]>([])
  const [tab, setTab] = createSignal<Tab>("adjust")
  const [draftCrop, setDraftCrop] = createSignal<Crop>(FULL)
  const [aspect, setAspect] = createSignal<number>()
  const [penColor, setPenColor] = createSignal("#ff3b30")
  const [penSize, setPenSize] = createSignal(1.2)
  const [textValue, setTextValue] = createSignal("")
  const [error, setError] = createSignal<string>()
  const [busy, setBusy] = createSignal<string>()
  const [instruction, setInstruction] = createSignal("")
  const [description, setDescription] = createSignal<string>()
  const [aiPrompt, setAiPrompt] = createSignal("")
  const [brush, setBrush] = createSignal<Brush>([])
  const [brushSize, setBrushSize] = createSignal(6)
  const [retouch, setRetouch] = createSignal("")
  const [exportOpen, setExportOpen] = createSignal(false)
  const [format, setFormat] = createSignal<"image/png" | "image/jpeg">("image/jpeg")
  /** The longest side in pixels; 0 is the original size, negative enlarges that many times. */
  const [maxSide, setMaxSide] = createSignal(0)
  // Reloads when paid models are unlocked or locked on this device.
  const [models] = createResource(() => String(paidModels(settings)), loadImageModels)
  const usable = createMemo(() => (models.error ? [] : editors(models() ?? [])))
  const model = useMediaModel("edit", usable, defaultImageModel)
  // Retouching sends two pictures: the photo, and the photo with the area marked.
  const retouchers = createMemo(() => usable().filter((m) => m.refs.most >= 2))
  const retoucher = () => retouchers().find((m) => m.id === model()?.id) ?? defaultImageModel(retouchers())
  const remover = () => (models.error ? undefined : models()?.find(isBackgroundRemover))
  let controller: AbortController | undefined
  let preview!: HTMLCanvasElement
  let stage!: HTMLDivElement
  let picker!: HTMLInputElement
  let camera!: HTMLInputElement

  onMount(async () => {
    // A picture sent here from the gallery comes before the one last open.
    if (props.picture) {
      open(props.picture.blob, props.picture.name)
      props.onPicture?.()
      return
    }
    const saved = await get<{ doc: Doc; name: string }>(SAVE_KEY).catch(() => undefined)
    if (saved?.doc && !doc()) {
      setDoc({ ...saved.doc, adjust: { ...NEUTRAL, ...saved.doc.adjust } })
      setName(saved.name)
    }
  })

  let saveTimer: ReturnType<typeof setTimeout> | undefined
  createEffect(() => {
    const d = doc()
    clearTimeout(saveTimer)
    saveTimer = setTimeout(() => d && void set(SAVE_KEY, { doc: d, name: name() }).catch(() => {}), 600)
  })

  /** A change with undo. Slider drags pass `merge` so one drag is one undo step. */
  let lastMerge = ""
  function change(fn: (d: Doc) => Doc, merge?: string) {
    const d = doc()
    if (!d) return
    if (!merge || merge !== lastMerge) {
      setPast((p) => [...p.slice(-29), d])
      setFuture([])
    }
    lastMerge = merge ?? ""
    setDoc(fn(d))
  }

  function undo() {
    const p = past()
    if (!p.length) return
    setFuture((f) => [doc()!, ...f])
    setDoc(p[p.length - 1])
    setPast(p.slice(0, -1))
    lastMerge = ""
  }

  function redo() {
    const f = future()
    if (!f.length) return
    setPast((p) => [...p, doc()!])
    setDoc(f[0])
    setFuture(f.slice(1))
    lastMerge = ""
  }

  function open(file: Blob, label: string) {
    setError(undefined)
    if (!file.type.startsWith("image/")) return setError("That isn't an image.")
    if (doc()) setPast((p) => [...p.slice(-29), doc()!])
    setFuture([])
    setDoc({ src: file, adjust: { ...NEUTRAL }, rotate: 0, flipH: false, flipV: false, crop: FULL, marks: [] })
    setName(label.replace(/\.[^.]+$/, "") || "photo")
    setDescription(undefined)
    setTab("adjust")
  }

  /** Swaps in a new picture (AI result), keeping the old one in undo. */
  function replaceSource(src: Blob) {
    change(() => ({ src, adjust: { ...NEUTRAL }, rotate: 0, flipH: false, flipV: false, crop: FULL, marks: [] }))
  }

  // Preview: re-rendered at most once per frame.
  let frame = 0
  createEffect(() => {
    const d = doc()
    const cropping = tab() === "crop"
    const painted = tab() === "retouch" ? brush() : []
    cancelAnimationFrame(frame)
    if (!d) return
    frame = requestAnimationFrame(async () => {
      const c = await render(d, PREVIEW_SIDE, { full: cropping })
      preview.width = c.width
      preview.height = c.height
      const g = preview.getContext("2d")!
      g.drawImage(c, 0, 0)
      if (painted.length) {
        const [over, o] = canvasOf(c.width, c.height)
        paintBrush(o, painted, c.width, c.height)
        g.globalAlpha = 0.45
        g.drawImage(over, 0, 0)
        g.globalAlpha = 1
      }
    })
  })
  onCleanup(() => {
    cancelAnimationFrame(frame)
    controller?.abort()
  })

  // Entering crop mode starts from the current crop.
  createEffect(() => {
    if (tab() === "crop" && doc()) setDraftCrop(doc()!.crop)
  })

  const rotatedSize = async () => {
    const d = doc()!
    const bmp = await bitmapOf(d.src)
    return d.rotate % 180 === 0 ? [bmp.width, bmp.height] : [bmp.height, bmp.width]
  }

  // Pointer helpers: fractions of the preview canvas.
  const frac = (e: PointerEvent): [number, number] => {
    const r = preview.getBoundingClientRect()
    return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))]
  }

  let stroke: Mark | undefined
  let painting = false
  function onCanvasDown(e: PointerEvent) {
    if (!doc()) return
    if (tab() === "retouch" && !busy()) {
      preview.setPointerCapture(e.pointerId)
      painting = true
      setBrush((b) => [...b, { size: brushSize() / 100, points: [frac(e)] }])
    }
    if (tab() === "draw") {
      preview.setPointerCapture(e.pointerId)
      stroke = { kind: "stroke", color: penColor(), size: penSize() / 100, points: [frac(e)] }
      change((d) => ({ ...d, marks: [...d.marks, stroke!] }))
    }
    if (tab() === "text" && textValue().trim()) {
      const [x, y] = frac(e)
      change((d) => ({ ...d, marks: [...d.marks, { kind: "text", color: penColor(), size: penSize() * 4 / 100, x, y, text: textValue().trim() }] }))
    }
  }
  function onCanvasMove(e: PointerEvent) {
    if (painting) return void setBrush((b) => [...b.slice(0, -1), { ...b.at(-1)!, points: [...b.at(-1)!.points, frac(e)] }])
    if (!stroke || stroke.kind !== "stroke") return
    stroke.points = [...stroke.points, frac(e)]
    setDoc((d) => d && { ...d, marks: [...d.marks.slice(0, -1), { ...stroke! } as Mark] })
  }
  const onCanvasUp = () => {
    stroke = undefined
    painting = false
  }

  // Crop box dragging: "move" or a corner ("nw", "ne", "sw", "se").
  let cropDrag: { mode: string; start: [number, number]; from: Crop; ratio?: number } | undefined
  async function startCrop(e: PointerEvent, mode: string) {
    e.stopPropagation()
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    const [w, h] = await rotatedSize()
    // Height fraction per width fraction that keeps the chosen pixel shape.
    cropDrag = { mode, start: frac(e), from: draftCrop(), ratio: aspect() ? w / h / aspect()! : undefined }
  }
  function moveCrop(e: PointerEvent) {
    if (!cropDrag) return
    const [x, y] = frac(e)
    const dx = x - cropDrag.start[0]
    const dy = y - cropDrag.start[1]
    const f = cropDrag.from
    if (cropDrag.mode === "move") return setDraftCrop(clampCrop({ ...f, x: f.x + dx, y: f.y + dy }))
    let { x: cx, y: cy, w, h } = f
    if (cropDrag.mode.includes("e")) w = f.w + dx
    if (cropDrag.mode.includes("s")) h = f.h + dy
    if (cropDrag.mode.includes("w")) {
      cx = f.x + dx
      w = f.w - dx
    }
    if (cropDrag.mode.includes("n")) {
      cy = f.y + dy
      h = f.h - dy
    }
    if (cropDrag.ratio) {
      // Keep the chosen shape: height follows width (in fractions of the image).
      const nh = w * cropDrag.ratio
      if (cropDrag.mode.includes("n")) cy = f.y + f.h - nh
      h = nh
    }
    setDraftCrop(clampCrop({ x: cx, y: cy, w, h }))
  }

  async function pickAspect(ratio: number | undefined) {
    setAspect(ratio)
    const [w, h] = await rotatedSize()
    setDraftCrop(aspectCrop(w, h, ratio))
  }

  async function exportImage() {
    const d = doc()
    if (!d) return
    setBusy("Exporting…")
    try {
      let c = await render(d, maxSide() > 0 ? maxSide() : Infinity)
      if (maxSide() < 0) c = enlarge(c, -maxSide())
      const ext = format() === "image/png" ? "png" : "jpg"
      download(`${name()}-edited.${ext}`, await toBlob(c, format(), 0.92))
      setExportOpen(false)
    } catch (e) {
      setError(reason(e))
    } finally {
      setBusy(undefined)
    }
  }

  async function aiAdjust() {
    const d = doc()
    if (!d || !instruction().trim()) return
    setBusy("Asking the AI…")
    setError(undefined)
    try {
      const reply = await ask(AI_ADJUST_PROMPT, `Current values: ${JSON.stringify(d.adjust)}\nRequest: ${instruction().trim()}`)
      const patch = parseAdjust(reply)
      if (!patch) throw new Error("The AI didn't give usable settings. Try rewording, or pick another model.")
      change((x) => ({ ...x, adjust: { ...x.adjust, ...patch } }))
      setInstruction("")
      setTab("adjust")
    } catch (e) {
      setError(reason(e))
    } finally {
      setBusy(undefined)
    }
  }

  async function describe() {
    const d = doc()
    if (!d) return
    setBusy("Looking at the photo…")
    setError(undefined)
    try {
      const small = await render(d, 1024)
      const url = small.toDataURL("image/jpeg", 0.85)
      setDescription(
        await ask("Describe photos clearly and helpfully: what's in it, the mood, and one or two ideas to make it look better.", [
          { type: "image_url", image_url: { url } },
          { type: "text", text: "Describe this photo." },
        ]),
      )
    } catch (e) {
      setError(`${reason(e)} (Describing needs a model that can see images.)`)
    } finally {
      setBusy(undefined)
    }
  }

  /** Runs an AI edit with a Stop button, putting any problem on screen. */
  async function withAI(label: string, work: (signal: AbortSignal) => Promise<void>) {
    controller = new AbortController()
    const { signal } = controller
    setBusy(label)
    setError(undefined)
    try {
      await work(signal)
    } catch (e) {
      if (!signal.aborted) setError(reason(e))
    } finally {
      controller = undefined
      setBusy(undefined)
    }
  }

  const aiEdit = () =>
    withAI("Editing with AI…", async (signal) => {
      const prompt = aiPrompt().trim()
      const picture = await toReference(await render(doc()!, 2048), 2048)
      const result = await editPicture(model()!, { prompt: `Edit this picture: ${prompt}. Keep everything else the same. Return the edited picture.`, references: [picture] }, signal, prompt)
      if (signal.aborted) return
      replaceSource(result)
      setAiPrompt("")
    })

  const removeBackground = () =>
    withAI("Removing the background…", async (signal) => {
      const result = await editPicture(remover()!, { prompt: "", references: [await toReference(await render(doc()!, 2048), 2048)] }, signal, "Background removed")
      if (signal.aborted) return
      replaceSource(result)
      // JPEG would fill the see-through parts in.
      setFormat("image/png")
    })

  /** Changes only the painted area: the AI redoes the whole picture, and just that part of it is used. */
  const aiRetouch = () =>
    withAI("Changing that part…", async (signal) => {
      const d = doc()!
      const what = retouch().trim()
      const full = await render(d, 4096)
      const w = full.width
      const h = full.height
      const [marked, m] = canvasOf(w, h)
      m.drawImage(full, 0, 0)
      paintBrush(m, brush(), w, h)
      const result = await editPicture(
        retoucher()!,
        {
          prompt: `The first picture is a photo. The second is the same photo with one area painted solid magenta. Redo the photo so that the painted area shows: ${what || "whatever would naturally be there, as if the object in it was never there"}. Match the lighting, perspective and texture around it. Keep the same framing, size and everything outside that area exactly as in the first picture. No magenta may remain. Return only the finished photo.`,
          references: [await toReference(full), await toReference(marked)],
        },
        signal,
        what || "Removed an object",
      )
      if (signal.aborted) return
      const edited = await createImageBitmap(result)
      if (!sameShape(edited, full)) throw new Error("The model changed the picture's shape, so that part couldn't be put back in place. Its version is in your pictures (Create). Try again, or another model.")
      // The mask grows a little and softens, so the join doesn't show.
      const [, mg] = canvasOf(w, h)
      const soft = Math.max(2, Math.round(Math.max(w, h) / 180))
      paintBrush(
        mg,
        brush().map((b) => ({ ...b, size: b.size + (soft * 2) / w })),
        w,
        h,
      )
      const [, eg] = canvasOf(w, h)
      eg.imageSmoothingQuality = "high"
      eg.drawImage(edited, 0, 0, w, h)
      const mask = boxBlur(mg.getImageData(0, 0, w, h).data, w, h, soft)
      const g = full.getContext("2d")!
      const blended = blendMasked(g.getImageData(0, 0, w, h).data, eg.getImageData(0, 0, w, h).data, mask as Uint8ClampedArray)
      g.putImageData(new ImageData(blended as Uint8ClampedArray<ArrayBuffer>, w, h), 0, 0)
      replaceSource(await toBlob(full))
      setBrush([])
      setRetouch("")
    })

  const cropStyle = () => {
    const c = draftCrop()
    return { left: `${c.x * 100}%`, top: `${c.y * 100}%`, width: `${c.w * 100}%`, height: `${c.h * 100}%` }
  }

  return (
    <div class="tool-view">
      <header class="topbar tool-top">
        <button class="icon-button mobile-only" aria-label="Open sidebar" onClick={props.onMenu}>
          <IconMenu />
        </button>
        <strong class="tool-title">Images</strong>
        {props.switcher}
        <Show when={doc()}>
          <input class="name-input" value={name()} onChange={(e) => setName(e.currentTarget.value || "photo")} aria-label="File name" />
        </Show>
        <span class="spacer" />
        <button class="icon-button" title="Undo" aria-label="Undo" disabled={!past().length} onClick={undo}>
          <IconUndo />
        </button>
        <button class="icon-button" title="Redo" aria-label="Redo" disabled={!future().length} onClick={redo}>
          <IconRedo />
        </button>
        <Show when={doc()}>
          <button class="button primary small-button" onClick={() => setExportOpen(!exportOpen())}>
            Export
          </button>
        </Show>
      </header>
      <Show when={exportOpen()}>
        <div class="export-panel">
          <select class="text-input" value={format()} onChange={(e) => setFormat(e.currentTarget.value as "image/png")} aria-label="Format">
            <option value="image/jpeg">JPEG (smaller)</option>
            <option value="image/png">PNG (best quality)</option>
          </select>
          <select class="text-input" value={maxSide()} onChange={(e) => setMaxSide(Number(e.currentTarget.value))} aria-label="Size">
            <option value="-4">Enlarge 4×</option>
            <option value="-2">Enlarge 2×</option>
            <option value="0">Full size</option>
            <option value="2048">Large (2048 px)</option>
            <option value="1080">Social (1080 px)</option>
            <option value="640">Small (640 px)</option>
          </select>
          <button class="button primary" disabled={!!busy()} onClick={() => void exportImage()}>
            Download
          </button>
        </div>
      </Show>
      <div class="tool-body photo-body">
        <Show
          when={doc()}
          fallback={
            <div class="photo-empty">
              <IconImage />
              <p class="muted">Open a photo to edit it, or take one with your camera. To make a new picture with AI, choose Create above.</p>
              <div class="tool-actions">
                <button class="button primary" onClick={() => picker.click()}>
                  Open photo
                </button>
                <button class="button ghost" onClick={() => camera.click()}>
                  <IconCamera /> Take photo
                </button>
              </div>
            </div>
          }
        >
          <div class="photo-stage" ref={stage}>
            <div class="photo-frame">
              <canvas
                ref={preview}
                class={`photo-canvas ${tab() === "draw" || tab() === "retouch" || (tab() === "text" && textValue().trim()) ? "drawing" : ""}`}
                onPointerDown={onCanvasDown}
                onPointerMove={onCanvasMove}
                onPointerUp={onCanvasUp}
                onPointerCancel={onCanvasUp}
              />
              <Show when={tab() === "crop"}>
                <div class="crop-box" style={cropStyle()} onPointerDown={(e) => void startCrop(e, "move")} onPointerMove={moveCrop} onPointerUp={() => (cropDrag = undefined)}>
                  <For each={["nw", "ne", "sw", "se"]}>
                    {(corner) => <span class={`crop-handle ${corner}`} onPointerDown={(e) => void startCrop(e, corner)} onPointerMove={moveCrop} onPointerUp={() => (cropDrag = undefined)} />}
                  </For>
                </div>
              </Show>
            </div>
          </div>
          <div class="tabs-row" role="tablist">
            <For
              each={[
                ["adjust", "Adjust"],
                ["filters", "Filters"],
                ["crop", "Crop"],
                ["draw", "Draw"],
                ["text", "Text"],
                ["retouch", "Retouch"],
                ["ai", "AI"],
              ] as [Tab, string][]}
            >
              {([id, label]) => (
                <button role="tab" class={tab() === id ? "on" : ""} aria-selected={tab() === id} onClick={() => setTab(id)}>
                  {label}
                </button>
              )}
            </For>
          </div>
          <Show when={error()}>
            <div class="notice error">{error()}</div>
          </Show>
          <Show when={busy()}>
            <div class="ai-row">
              <span class="small-text shimmer">{busy()}</span>
              <Show when={controller}>
                <button class="button ghost small-button" onClick={() => controller?.abort()}>
                  Stop
                </button>
              </Show>
            </div>
          </Show>
          <Show when={tab() === "retouch"}>
            <section class="ai-box">
              <h3>Change part of the photo</h3>
              <Show when={retouchers().length} fallback={<Show when={!models.loading}><NeedsPaid>Retouching uses OpenRouter's picture models, which are paid (usually $0.03 to $0.15 a go).</NeedsPaid></Show>}>
                <p class="small-text muted">Paint over what you want to change, then say what should be there. Leave it blank to remove what's painted. The rest of the photo isn't touched.</p>
                <div class="tool-actions pen-row">
                  <label class="slider small">
                    <span>Brush size</span>
                    <input type="range" min="1" max="20" step="0.5" value={brushSize()} onInput={(e) => setBrushSize(Number(e.currentTarget.value))} />
                  </label>
                  <button class="button ghost small-button" disabled={!brush().length || !!busy()} onClick={() => setBrush((b) => b.slice(0, -1))}>
                    Undo stroke
                  </button>
                  <button class="button ghost small-button" disabled={!brush().length || !!busy()} onClick={() => setBrush([])}>
                    Clear
                  </button>
                </div>
                <div class="ai-row">
                  <input class="text-input" placeholder='e.g. "a sleeping cat", or blank to remove' aria-label="What should be there" value={retouch()} onInput={(e) => setRetouch(e.currentTarget.value)} />
                  <button class="button primary" disabled={!brush().length || !retoucher() || !!busy()} onClick={() => void aiRetouch()}>
                    <IconSparkle /> {retouch().trim() ? "Change" : "Remove"}
                  </button>
                </div>
                <MediaModel label="Model" use="edit" models={retouchers()} />
              </Show>
            </section>
          </Show>
          <Show when={tab() === "adjust"}>
            <div class="sliders">
              <For each={ADJUST_LABELS}>
                {([key, label]) => (
                  <label class="slider">
                    <span>
                      {label} <small class="muted">{doc()!.adjust[key]}</small>
                    </span>
                    <input
                      type="range"
                      min={RANGES[key][0]}
                      max={RANGES[key][1]}
                      value={doc()!.adjust[key]}
                      onInput={(e) => {
                        const v = Number(e.currentTarget.value)
                        change((d) => ({ ...d, adjust: { ...d.adjust, [key]: v } }), `adjust:${key}`)
                      }}
                      onDblClick={() => change((d) => ({ ...d, adjust: { ...d.adjust, [key]: NEUTRAL[key] } }))}
                    />
                  </label>
                )}
              </For>
              <button class="button ghost" onClick={() => change((d) => ({ ...d, adjust: { ...NEUTRAL } }))}>
                Reset adjustments
              </button>
            </div>
          </Show>
          <Show when={tab() === "filters"}>
            <div class="tool-grid">
              <For each={PRESETS}>
                {(p) => (
                  <button class="tool-btn" onClick={() => change((d) => ({ ...d, adjust: { ...NEUTRAL, ...p.adjust } }))}>
                    {p.name}
                  </button>
                )}
              </For>
            </div>
          </Show>
          <Show when={tab() === "crop"}>
            <div class="tool-actions">
              <For each={ASPECTS}>
                {([label, ratio]) => (
                  <button class={`chip ${aspect() === ratio ? "on" : ""}`} onClick={() => void pickAspect(ratio)}>
                    {label}
                  </button>
                )}
              </For>
            </div>
            <div class="tool-actions">
              <button class="tool-btn" onClick={() => {
                  change((d) => turnDoc(d, "left"))
                  setDraftCrop(turnCrop(draftCrop(), "left"))
                }}>
                <IconRotate /> Rotate left
              </button>
              <button class="tool-btn" onClick={() => {
                  change((d) => turnDoc(d, "right"))
                  setDraftCrop(turnCrop(draftCrop(), "right"))
                }}>
                <IconRotate /> Rotate right
              </button>
              <button class="tool-btn" onClick={() => {
                  change((d) => turnDoc(d, "flipH"))
                  setDraftCrop(turnCrop(draftCrop(), "flipH"))
                }}>
                <IconFlip /> Flip
              </button>
              <button class="tool-btn" onClick={() => {
                  change((d) => turnDoc(d, "flipV"))
                  setDraftCrop(turnCrop(draftCrop(), "flipV"))
                }}>
                <IconFlip /> Flip vertical
              </button>
            </div>
            <div class="tool-actions">
              <button
                class="button primary"
                onClick={() => {
                  change((d) => ({ ...d, crop: draftCrop(), marks: [] }))
                  setTab("adjust")
                }}
              >
                <IconCrop /> Apply crop
              </button>
              <button class="button ghost" onClick={() => setDraftCrop(FULL)}>
                Reset
              </button>
            </div>
            <p class="muted small-text">Drag the box to move it, or its corners to resize. Applying a crop clears drawings and text.</p>
          </Show>
          <Show when={tab() === "draw" || tab() === "text"}>
            <Show when={tab() === "text"}>
              <input class="text-input" placeholder="Type text, then tap the photo to place it" value={textValue()} onInput={(e) => setTextValue(e.currentTarget.value)} />
            </Show>
            <div class="tool-actions pen-row">
              <For each={["#ff3b30", "#ff9500", "#ffcc00", "#34c759", "#007aff", "#af52de", "#ffffff", "#000000"]}>
                {(c) => <button class={`swatch ${penColor() === c ? "on" : ""}`} style={{ background: c }} aria-label={`Colour ${c}`} onClick={() => setPenColor(c)} />}
              </For>
              <label class="slider small">
                <span>Size</span>
                <input type="range" min="0.3" max="5" step="0.1" value={penSize()} onInput={(e) => setPenSize(Number(e.currentTarget.value))} />
              </label>
            </div>
            <div class="tool-actions">
              <span class="muted small-text">{tab() === "draw" ? "Draw on the photo with your finger or mouse." : ""}</span>
              <Show when={doc()!.marks.length}>
                <button class="button ghost" onClick={() => change((d) => ({ ...d, marks: d.marks.slice(0, -1) }))}>
                  {tab() === "draw" ? <IconPen /> : <IconText />} Remove last
                </button>
                <button class="button ghost" onClick={() => change((d) => ({ ...d, marks: [] }))}>
                  Clear all
                </button>
              </Show>
            </div>
          </Show>
          <Show when={tab() === "ai"}>
            <section class="ai-box">
              <h3>Tell the AI what you want</h3>
              <div class="ai-row">
                <input
                  class="text-input"
                  placeholder='e.g. "brighter and warmer, like golden hour"'
                  value={instruction()}
                  onInput={(e) => setInstruction(e.currentTarget.value)}
                  onKeyDown={(e) => e.key === "Enter" && void aiAdjust()}
                />
                <button class="button primary" disabled={!instruction().trim() || !!busy()} onClick={() => void aiAdjust()}>
                  <IconSparkle /> Apply
                </button>
              </div>
              <button class="button ghost" disabled={!!busy()} onClick={() => void describe()}>
                Describe this photo
              </button>
              <Show when={description()}>
                <div class="transcript">
                  <p>{description()}</p>
                </div>
              </Show>
            </section>
            <section class="ai-box">
              <h3>Edit the whole photo with AI</h3>
              <Show when={usable().length} fallback={<Show when={!models.loading}><NeedsPaid>AI edits use OpenRouter's picture models, which are paid (usually $0.03 to $0.15 a go).</NeedsPaid></Show>}>
                <textarea class="text-input" rows={2} placeholder='e.g. "make it snowy", "turn it into a watercolour"' aria-label="What to change" value={aiPrompt()} onInput={(e) => setAiPrompt(e.currentTarget.value)} />
                <div class="ai-row">
                  <button class="button primary" disabled={!aiPrompt().trim() || !model() || !!busy()} onClick={() => void aiEdit()}>
                    <IconSparkle /> Edit photo
                  </button>
                  <Show when={remover()}>
                    <button class="button ghost" disabled={!!busy()} onClick={() => void removeBackground()}>
                      Remove background
                    </button>
                  </Show>
                </div>
                <MediaModel label="Model" use="edit" models={usable()} />
              </Show>
            </section>
          </Show>
          <div class="tool-actions">
            <button class="button ghost" onClick={() => picker.click()}>
              Open another photo
            </button>
            <button
              class="button ghost"
              onClick={async () => {
                if (!confirm("Close this photo? Export it first if you want to keep it.")) return
                setDoc(undefined)
                setPast([])
                setFuture([])
                await del(SAVE_KEY).catch(() => {})
              }}
            >
              Close
            </button>
          </div>
        </Show>
        <input ref={picker} type="file" accept="image/*" hidden onChange={(e) => e.currentTarget.files?.[0] && (open(e.currentTarget.files[0], e.currentTarget.files[0].name), (picker.value = ""))} />
        <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={(e) => e.currentTarget.files?.[0] && (open(e.currentTarget.files[0], "camera"), (camera.value = ""))} />
      </div>
    </div>
  )
}
