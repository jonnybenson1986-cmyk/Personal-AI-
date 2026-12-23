// What OpenRouter's image, video and voice models can do, and the requests to make with them.
// Models differ a lot (sizes, lengths, how many pictures at once), so every option offered
// comes from the model's own description. Pure functions, unit tested.

interface Range {
  type: string
  values?: (string | number)[]
  min?: number
  max?: number
}

export interface RawImageModel {
  id: string
  name?: string
  architecture?: { input_modalities?: string[]; output_modalities?: string[] }
  supported_parameters?: Record<string, Range>
}

export interface ImageModel {
  id: string
  name: string
  free: boolean
  aspects: string[]
  resolutions: string[]
  qualities: string[]
  /** Can make the background see-through. */
  transparent: boolean
  seed: boolean
  /** Pictures per request. */
  most: number
  /** How many pictures it can be given; `least` above 0 means it only edits. */
  refs: { least: number; most: number }
  /** Makes SVGs rather than pixels. */
  vector: boolean
}

const isFree = (id: string) => id.endsWith(":free")
const cleanName = (name: string) => name.replace(/\s*\(free\)\s*$/i, "")
const texts = (r?: Range) => (r?.values ?? []).map(String)

/** The image models this device can use: free ones always, paid ones once unlocked. */
export function imageModelsFrom(list: RawImageModel[], paid: boolean): ImageModel[] {
  return list
    .filter((m) => m.architecture?.output_modalities?.includes("image") !== false && (paid || isFree(m.id)) && !m.id.endsWith(":batch"))
    .map((m) => {
      const p = m.supported_parameters ?? {}
      return {
        id: m.id,
        name: cleanName(m.name ?? m.id),
        free: isFree(m.id),
        aspects: texts(p.aspect_ratio),
        resolutions: texts(p.resolution),
        qualities: texts(p.quality),
        transparent: texts(p.background).includes("transparent"),
        seed: !!p.seed,
        most: Math.max(1, p.n?.max ?? 1),
        refs: { least: p.input_references?.min ?? 0, most: p.input_references?.max ?? 0 },
        vector: /vector/i.test(m.id),
      }
    })
    .sort((a, b) => Number(b.free) - Number(a.free) || a.name.localeCompare(b.name))
}

/** A tool rather than an artist: takes a picture and removes its background, with no prompt. */
export const isBackgroundRemover = (m: { id: string }) => /remove-background/i.test(m.id)

/** Models that make pictures from words. */
export const creators = (list: ImageModel[]) => list.filter((m) => m.refs.least === 0 && !isBackgroundRemover(m))
/** Models that change a picture they're given. */
export const editors = (list: ImageModel[]) => list.filter((m) => m.refs.most >= 1 && !m.vector && !isBackgroundRemover(m))

// Good general models at a modest price, tried in order; the list changes, so patterns.
const IMAGE_FIRST = [/:free$/, /gemini-3\.\d-flash-image$/, /gemini-.*flash.*image/, /seedream/, /flux/]
const VIDEO_FIRST = [/:free$/, /veo-3\.\d-lite/, /grok-imagine-video.*lite/, /wan-3/, /seedance.*mini/]
/** The model to start with when none has been chosen (or the chosen one is gone). */
function startWith<T extends { id: string }>(list: T[], patterns: RegExp[]) {
  for (const p of patterns) {
    const hit = list.find((m) => p.test(m.id))
    if (hit) return hit
  }
  return list[0]
}
export const defaultImageModel = (list: ImageModel[]) => startWith(list, IMAGE_FIRST)
export const defaultVideoModel = (list: VideoModel[]) => startWith(list, VIDEO_FIRST)

export const STYLES: { id: string; label: string; prompt: string }[] = [
  { id: "photo", label: "Photo", prompt: "a realistic photograph, natural light, fine detail, shallow depth of field" },
  { id: "cinematic", label: "Cinematic", prompt: "a cinematic film still, dramatic lighting, rich colour grading, wide framing" },
  { id: "product", label: "Product shot", prompt: "a clean studio product photograph, soft even lighting, plain uncluttered background" },
  { id: "digital", label: "Digital art", prompt: "polished digital illustration, strong composition, vivid colour" },
  { id: "3d", label: "3D render", prompt: "a high-quality 3D render, soft global illumination, realistic materials" },
  { id: "watercolour", label: "Watercolour", prompt: "a loose watercolour painting, visible paper texture, soft bleeding edges" },
  { id: "oil", label: "Oil painting", prompt: "an oil painting with visible brush strokes and rich layered colour" },
  { id: "anime", label: "Anime", prompt: "anime-style illustration, clean line work, expressive lighting" },
  { id: "line", label: "Line art", prompt: "simple black line art on white, even strokes, no shading" },
  { id: "flat", label: "Flat vector", prompt: "flat vector illustration, simple geometric shapes, limited palette, no gradients" },
  { id: "pixel", label: "Pixel art", prompt: "detailed pixel art with a limited retro palette and crisp square pixels" },
  { id: "vintage", label: "Vintage", prompt: "a vintage print, faded inks, slight grain, mid-century look" },
]

/** The prompt with its style, and what to keep out in words (no model takes that separately). */
export function fullPrompt(prompt: string, style?: string, avoid?: string) {
  const s = STYLES.find((x) => x.id === style)
  return [prompt.trim(), s && `Style: ${s.prompt}.`, avoid?.trim() && `Leave out: ${avoid.trim().replace(/[.\s]+$/, "")}.`].filter(Boolean).join("\n\n")
}

export interface ImageOptions {
  prompt: string
  style?: string
  avoid?: string
  aspect?: string
  resolution?: string
  quality?: string
  transparent?: boolean
  seed?: number
  count?: number
  /** Pictures to edit or work from, as data URLs. */
  references?: string[]
}

const picture = (url: string) => ({ type: "image_url", image_url: { url } })

/** The requests for a number of pictures: one, or several when the model makes fewer at a time. */
export function imageRequests(model: ImageModel, o: ImageOptions): Record<string, unknown>[] {
  const count = Math.max(1, Math.min(4, o.count ?? 1))
  const body: Record<string, unknown> = { model: model.id }
  // A tool like the background remover takes only a picture.
  body.prompt = fullPrompt(o.prompt, o.style, o.avoid) || "Remove the background."
  if (o.aspect && model.aspects.includes(o.aspect)) body.aspect_ratio = o.aspect
  if (o.resolution && model.resolutions.includes(o.resolution)) body.resolution = o.resolution
  if (o.quality && model.qualities.includes(o.quality)) body.quality = o.quality
  if (o.transparent && model.transparent) Object.assign(body, { background: "transparent", output_format: "png" })
  if (o.references?.length && model.refs.most) body.input_references = o.references.slice(0, model.refs.most).map(picture)
  const seed = model.seed ? o.seed : undefined
  const out: Record<string, unknown>[] = []
  for (let left = count, i = 0; left > 0; left -= model.most, i++) {
    const n = Math.min(left, model.most)
    // Separate requests with one seed would all give the same picture.
    out.push({ ...body, ...(n > 1 ? { n } : {}), ...(seed !== undefined ? { seed: seed + i } : {}) })
  }
  return out
}

export interface PriceLine {
  billable: string
  unit: string
  cost_usd: number
  variant?: string
}

// Google bills pictures as tokens, a set number for each size.
const GEMINI_TOKENS: Record<string, number> = { "512": 750, "1K": 1120, "2K": 1680, "4K": 2520 }

/** Roughly what one picture costs in dollars, when the price list says enough to tell. */
export function imagePrice(id: string, lines: PriceLine[], o: Pick<ImageOptions, "resolution" | "quality">): number | undefined {
  const output = lines.filter((l) => l.billable === "output_image")
  const each = output.filter((l) => l.unit === "image")
  if (each.length) {
    const wanted = [o.quality, o.resolution ?? "1K"].filter(Boolean).map((v) => v!.toLowerCase())
    const score = (l: PriceLine) => (l.variant ?? "").toLowerCase().split("_").filter((v) => wanted.includes(v)).length
    // When it could be either of two prices, say the higher one.
    return [...each].sort((a, b) => score(b) - score(a) || b.cost_usd - a.cost_usd)[0].cost_usd
  }
  const token = output.find((l) => l.unit === "token")
  const tokens = GEMINI_TOKENS[o.resolution ?? "1K"]
  return token && tokens && id.startsWith("google/") ? token.cost_usd * tokens : undefined
}

export interface RawVideoModel {
  id: string
  name?: string
  supported_durations?: number[] | null
  supported_resolutions?: string[] | null
  supported_aspect_ratios?: string[] | null
  supported_frame_images?: string[] | null
  generate_audio?: boolean | null
  seed?: boolean | null
  pricing_skus?: Record<string, string> | null
  required_input_modalities?: string[] | null
}

export interface VideoModel {
  id: string
  name: string
  free: boolean
  durations: number[]
  resolutions: string[]
  aspects: string[]
  firstFrame: boolean
  lastFrame: boolean
  audio: boolean
  seed: boolean
  /** Only animates a picture; it can't start from words alone. */
  needsPicture: boolean
  prices: Record<string, number>
}

const lines = (r: string) => (/^4k/i.test(r) ? 2160 : /^2k/i.test(r) ? 1440 : /^1k/i.test(r) ? 1024 : parseInt(r, 10) || 720)

/** Video models that work from words or a picture (not ones that need a video or a voice track). */
export function videoModelsFrom(list: RawVideoModel[]): VideoModel[] {
  return list
    .filter((m) => (m.required_input_modalities ?? []).every((x) => x === "text" || x === "image") && m.supported_resolutions?.length)
    .map((m) => ({
      id: m.id,
      name: cleanName(m.name ?? m.id),
      free: isFree(m.id),
      durations: [...new Set(m.supported_durations ?? [])].filter((d) => d > 0).sort((a, b) => a - b),
      resolutions: [...(m.supported_resolutions ?? [])].sort((a, b) => lines(a) - lines(b)),
      aspects: m.supported_aspect_ratios ?? [],
      firstFrame: !!m.supported_frame_images?.includes("first_frame"),
      lastFrame: !!m.supported_frame_images?.includes("last_frame"),
      audio: !!m.generate_audio,
      seed: !!m.seed,
      needsPicture: !!m.required_input_modalities?.includes("image"),
      prices: Object.fromEntries(Object.entries(m.pricing_skus ?? {}).map(([k, v]) => [k, Number(v)])),
    }))
    .sort((a, b) => Number(b.free) - Number(a.free) || a.name.localeCompare(b.name))
}

export interface VideoOptions {
  prompt: string
  style?: string
  avoid?: string
  duration?: number
  resolution?: string
  aspect?: string
  audio?: boolean
  seed?: number
  /** Pictures to start and end on, as data URLs. */
  first?: string
  last?: string
}

export function videoRequest(model: VideoModel, o: VideoOptions): Record<string, unknown> {
  const frames = [
    ...(o.first && model.firstFrame ? [{ ...picture(o.first), frame_type: "first_frame" }] : []),
    ...(o.last && model.lastFrame ? [{ ...picture(o.last), frame_type: "last_frame" }] : []),
  ]
  return {
    model: model.id,
    prompt: fullPrompt(o.prompt, o.style, o.avoid),
    ...(o.duration && model.durations.includes(o.duration) ? { duration: o.duration } : {}),
    ...(o.resolution && model.resolutions.includes(o.resolution) ? { resolution: o.resolution } : {}),
    // With a picture to start on, the video takes the picture's shape.
    ...(o.aspect && model.aspects.includes(o.aspect) && !frames.length ? { aspect_ratio: o.aspect } : {}),
    ...(model.audio && o.audio !== undefined ? { generate_audio: o.audio } : {}),
    ...(model.seed && o.seed !== undefined ? { seed: o.seed } : {}),
    ...(frames.length ? { frame_images: frames } : {}),
  }
}

const RATIO: Record<string, number> = { "16:9": 16 / 9, "9:16": 16 / 9, "4:3": 4 / 3, "3:4": 4 / 3, "1:1": 1, "21:9": 21 / 9, "9:21": 21 / 9, "3:2": 1.5, "2:3": 1.5 }

/** Roughly what a video costs in dollars. Undefined when the model's prices don't say. */
export function videoPrice(m: VideoModel, o: Pick<VideoOptions, "duration" | "resolution" | "audio" | "aspect" | "first">): number | undefined {
  const seconds = o.duration ?? m.durations[0]
  if (!seconds) return undefined
  const res = (o.resolution ?? m.resolutions[0] ?? "").toLowerCase()
  const sound = m.audio && o.audio !== false ? "with_audio" : "without_audio"
  const pick = (...keys: string[]) => keys.map((k) => m.prices[k]).find((v) => v !== undefined && Number.isFinite(v))
  const dollars = pick(`duration_seconds_${sound}_${res}`, `duration_seconds_${res}`, `video_output_seconds_${res}`, `duration_seconds_${sound}`, "duration_seconds")
  const cents = pick(`cents_per_video_output_second_${res}`, `cents_per_second_output_${res}`, `cents_per_second_output_low_${res}`, "cents_per_second_output")
  const picture = o.first ? (pick("cents_per_image_input") ?? 0) / 100 : 0
  if (dollars !== undefined) return dollars * seconds + picture
  if (cents !== undefined) return (cents / 100) * seconds + picture
  // Priced by tokens: width × height × frames ÷ 1024, at 24 frames a second.
  const token = pick(`video_tokens_${res}`, ...(sound === "without_audio" ? ["video_tokens_without_audio"] : []), "video_tokens")
  if (token === undefined) return undefined
  const h = lines(res)
  return ((h * h * (RATIO[o.aspect ?? "16:9"] ?? 16 / 9) * 24 * seconds) / 1024) * token
}

export const dollars = (n: number) => (n < 0.01 ? "under $0.01" : n < 10 ? `$${n.toFixed(2)}` : `$${Math.round(n)}`)

export interface RawVoiceModel {
  id: string
  name?: string
  input_modalities?: { type: string; max_characters?: number }[]
  output_modalities?: { type: string; supported_parameters?: Record<string, Range> }[]
}

export interface VoiceModel {
  id: string
  name: string
  free: boolean
  voices: string[]
  format: "mp3" | "wav" | "pcm"
  speed?: [number, number]
  /** Takes directions like "warm and slow". */
  directions: boolean
  most: number
}

export function voiceModelsFrom(list: RawVoiceModel[], paid: boolean): VoiceModel[] {
  return list
    .filter((m) => (paid || isFree(m.id)) && !m.id.endsWith(":batch"))
    .map((m) => {
      const p = m.output_modalities?.find((o) => o.type === "speech")?.supported_parameters ?? {}
      const formats = texts(p.response_format)
      return {
        id: m.id,
        name: cleanName(m.name ?? m.id),
        free: isFree(m.id),
        voices: texts(p.voice),
        format: (["mp3", "wav", "pcm"] as const).find((f) => formats.includes(f)) ?? "pcm",
        ...(p.speed?.min && p.speed.max ? { speed: [p.speed.min, p.speed.max] as [number, number] } : {}),
        directions: !!p.instructions,
        most: m.input_modalities?.find((i) => i.type === "text")?.max_characters ?? 4_000,
      }
    })
    .sort((a, b) => Number(b.free) - Number(a.free) || a.name.localeCompare(b.name))
}

/** Text in pieces a voice model will take, split where a sentence or paragraph ends. */
export function speechParts(text: string, most: number): string[] {
  const out: string[] = []
  let rest = text.trim()
  while (rest.length > most) {
    const piece = rest.slice(0, most)
    const at = Math.max(piece.lastIndexOf("\n"), ...[". ", "! ", "? ", "。"].map((e) => piece.lastIndexOf(e) + 1))
    const cut = at > most * 0.3 ? at : Math.max(piece.lastIndexOf(" "), 0) || most
    out.push(rest.slice(0, cut).trim())
    rest = rest.slice(cut).trim()
  }
  return [...out, rest].filter(Boolean)
}
