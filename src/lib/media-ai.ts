// The AI behind the Images, Video and Audio screens, all through OpenRouter: which models
// there are, editing pictures, transcribing and speaking. (Making pictures and videos is in
// gallery.ts.) Most of these models are paid, so they need paid models unlocked (the passcode,
// or your own key with credit); a few voices and a transcription model are free.
import { type Clip, encodeWav, speechChunks } from "./audioops"
import { addPicture, imagesNow } from "./gallery"
import { type ImageModel, type ImageOptions, imageModelsFrom, imageRequests, type PriceLine, type RawImageModel, type RawVideoModel, type RawVoiceModel, speechParts, type VideoModel, videoModelsFrom, type VoiceModel, voiceModelsFrom } from "./mediaspec"
import { type ListenModel, listenModelsFrom, pcmToWav } from "./mediaops"
import { getJson, post, postJson } from "./openrouter"
import { lastOpenRouterModels, listModels, paidModels, streamChat } from "./providers"
import { settings } from "./store"

// Each list is loaded once per visit; one that failed is tried again next time.
const lists = new Map<string, Promise<unknown>>()
function once<T>(path: string): Promise<T[]> {
  if (!lists.has(path)) {
    const p = getJson<{ data: T[] }>(path).then((r) => r.data)
    p.catch(() => lists.delete(path))
    lists.set(path, p)
  }
  return lists.get(path) as Promise<T[]>
}

const paid = () => paidModels(settings)

export const loadImageModels = async (): Promise<ImageModel[]> => imageModelsFrom(await once<RawImageModel>("/images/models"), paid())
/** Every video model; making one always needs paid models unlocked. */
export const loadVideoModels = async (): Promise<VideoModel[]> => (paid() ? videoModelsFrom(await once<RawVideoModel>("/videos/models")) : [])
export const loadVoices = async (): Promise<VoiceModel[]> => voiceModelsFrom(await once<RawVoiceModel>("/audio/speech/models"), paid())
export async function loadListeners(): Promise<ListenModel[]> {
  const [dedicated] = await Promise.all([
    paid() ? once<{ id: string; name?: string }>("/audio/transcriptions/models").catch(() => []) : [],
    lastOpenRouterModels.length ? undefined : listModels(settings).catch(() => undefined),
  ])
  return listenModelsFrom(lastOpenRouterModels, dedicated, paid())
}

const prices = new Map<string, Promise<PriceLine[]>>()
/** What a picture model charges, from the first provider that serves it. */
export function priceLines(id: string) {
  if (!prices.has(id)) {
    const p = getJson<{ endpoints?: { pricing?: PriceLine[] }[] }>(`/images/models/${id}/endpoints`).then((r) => r.endpoints?.[0]?.pricing ?? [])
    p.catch(() => prices.delete(id))
    prices.set(id, p)
  }
  return prices.get(id)!
}

function readDataUrl(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
}

/** A picture as a data URL small enough to send: JPEG, or PNG when it has to stay exact. */
export async function toReference(picture: Blob | HTMLCanvasElement, max = 1536, type: "image/jpeg" | "image/png" = "image/jpeg") {
  const source = picture instanceof Blob ? await createImageBitmap(picture) : picture
  const k = Math.min(1, max / Math.max(source.width, source.height))
  const c = document.createElement("canvas")
  c.width = Math.max(1, Math.round(source.width * k))
  c.height = Math.max(1, Math.round(source.height * k))
  const g = c.getContext("2d")!
  if (type === "image/jpeg") {
    // JPEG has no transparency; without this, see-through parts turn black.
    g.fillStyle = "#fff"
    g.fillRect(0, 0, c.width, c.height)
  }
  g.imageSmoothingQuality = "high"
  g.drawImage(source, 0, 0, c.width, c.height)
  return c.toDataURL(type, 0.9)
}

/** Edits a picture with words. The result is kept with your pictures too, since it was paid for. */
export async function editPicture(model: ImageModel, options: ImageOptions, signal?: AbortSignal, label = options.prompt) {
  const { blobs, cost } = await imagesNow(imageRequests(model, { ...options, count: 1 })[0], signal)
  void addPicture(blobs[0], label, model, cost)
  return blobs[0]
}

const wav = (c: Clip) => new Blob([encodeWav(c) as Uint8Array<ArrayBuffer>], { type: "audio/wav" })

/**
 * Speech to text. Long recordings go in pieces, split where it's quiet, because providers stop
 * after a minute of work and a whole one is too large to send. `heard` gets the text so far.
 */
export async function transcribe(clip: Clip, model: ListenModel, heard: (text: string, part: number, parts: number) => void, signal?: AbortSignal) {
  const chunks = speechChunks(clip)
  const texts: string[] = []
  for (const [i, chunk] of chunks.entries()) {
    const data = (await readDataUrl(wav(chunk))).split(",")[1]
    texts.push((model.chat ? await listenByChat(model.id, data, signal) : ((await postJson<{ text?: string }>("/audio/transcriptions", { model: model.id, input_audio: { data, format: "wav" } }, signal)).text ?? "")).trim())
    heard(texts.filter(Boolean).join(" "), i + 1, chunks.length)
  }
  return texts.filter(Boolean).join(" ")
}

async function listenByChat(model: string, data: string, signal?: AbortSignal) {
  let text = ""
  await streamChat({
    messages: [
      {
        role: "user",
        content: [
          { type: "text", text: "Transcribe this recording word for word. Reply with only the transcript, nothing else. If there's no speech, reply with nothing but (no speech)." },
          { type: "input_audio", input_audio: { data, format: "wav" } },
        ] as unknown as string,
      },
    ],
    model: { id: model },
    level: "quick",
    // Straight through, not as a background job: the recording is large and this is quick.
    credentials: settings,
    signal: signal ?? new AbortController().signal,
    events: { text: (d) => (text += d), thinking: () => {}, servedBy: () => {} },
  })
  return /^\(no speech\)\.?$/i.test(text.trim()) ? "" : text
}

/** Text to speech. Long text is read in parts, which come back in order to be joined. */
export async function speak(text: string, model: VoiceModel, o: { voice?: string; speed?: number; directions?: string }, signal?: AbortSignal): Promise<Blob[]> {
  const out: Blob[] = []
  for (const input of speechParts(text, model.most)) {
    const res = await post(
      "/audio/speech",
      {
        model: model.id,
        input,
        response_format: model.format,
        ...(o.voice ? { voice: o.voice } : {}),
        ...(model.speed && o.speed && o.speed !== 1 ? { speed: Math.min(model.speed[1], Math.max(model.speed[0], o.speed)) } : {}),
        ...(model.directions && o.directions?.trim() ? { instructions: o.directions.trim() } : {}),
      },
      signal,
    )
    const bytes = new Uint8Array(await res.arrayBuffer())
    if (!bytes.length) throw new Error("The voice model answered without audio. Try another voice.")
    const type = res.headers.get("content-type") ?? ""
    const rate = Number(type.match(/rate=(\d+)/)?.[1]) || 24_000
    // Raw sound has no header saying what it is, so it gets one.
    out.push(model.format === "pcm" ? pcmToWav(bytes, rate) : new Blob([bytes], { type: model.format === "mp3" ? "audio/mpeg" : "audio/wav" }))
  }
  return out
}

/** One complete answer from the current chat model (no streaming UI needed). */
export async function ask(system: string, user: string | ({ type: "text"; text: string } | { type: "image_url"; image_url: { url: string } })[], signal?: AbortSignal) {
  let text = ""
  await streamChat({
    messages: [
      { role: "system", content: system },
      { role: "user", content: user as string },
    ],
    model: settings.models[0],
    credentials: settings,
    signal: signal ?? new AbortController().signal,
    events: { text: (d) => (text += d), thinking: () => {}, servedBy: () => {} },
    level: "normal",
  })
  return text
}
