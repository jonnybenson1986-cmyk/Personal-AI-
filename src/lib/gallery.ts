// Pictures and videos made with AI: starting them, following them until they're done, and
// keeping them on this device. OpenRouter makes them as jobs on its own servers, so the job's
// id is saved the moment there is one: if the app closes, it picks the result up next time.
import { createStore, produce, reconcile } from "solid-js/store"
import { del, get, set } from "idb-keyval"
import { type ImageModel, type ImageOptions, imageRequests, type VideoModel, type VideoOptions, videoRequest } from "./mediaspec"
import { ApiError, getBlob, getJson, postJson, reason } from "./openrouter"
import { isAbort } from "./providers"
import { uid } from "./store"

export interface MediaItem {
  id: string
  kind: "image" | "video"
  /** What the user typed. */
  prompt: string
  model: string
  modelName: string
  at: number
  /** starting: being sent; working: OpenRouter is making it; saving: downloading it to this device. */
  status: "starting" | "working" | "saving" | "done" | "error"
  /** OpenRouter's job, until the result is saved here. */
  job?: string
  /** Which of the job's results this is. */
  index?: number
  error?: string
  /** How much is downloaded, 0 to 1. */
  progress?: number
  /** Dollars, as billed. */
  cost?: number
  width?: number
  height?: number
  seconds?: number
  type?: string
  size?: number
  /** A small copy for the gallery, as a data URL. */
  thumb?: string
  /** The settings it was made with, to use again. */
  options: SavedOptions
}

export type SavedOptions = Omit<ImageOptions, "references"> & Omit<VideoOptions, "first" | "last">

const KEY = "media:index"
const blobKey = (id: string) => `media:file:${id}`
const IMAGE_LIMIT_MS = 20 * 60_000
const VIDEO_LIMIT_MS = 60 * 60_000

export const [gallery, setGallery] = createStore<{ items: MediaItem[] }>({ items: [] })
export const items = (kind: MediaItem["kind"]) => gallery.items.filter((i) => i.kind === kind)
export const making = (kind: MediaItem["kind"]) => items(kind).some(active)
export const active = (i: MediaItem) => i.status === "starting" || i.status === "working" || i.status === "saving"

let loaded = false
function save() {
  if (loaded) void set(KEY, JSON.parse(JSON.stringify(gallery.items))).catch(() => {})
}
function edit(id: string, fn: (i: MediaItem) => void) {
  setGallery("items", (i) => i.id === id, produce(fn))
  // Download progress changes many times a second and isn't worth keeping.
  if (gallery.items.find((i) => i.id === id)?.status !== "saving") save()
}
const find = (id: string) => gallery.items.find((i) => i.id === id)
const controllers = new Map<string, AbortController>()

export const mediaBlob = (id: string) => get<Blob>(blobKey(id)).catch(() => undefined)

function sleep(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const stop = () => {
      clearTimeout(timer)
      reject(new DOMException("Stopped", "AbortError"))
    }
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", stop)
      resolve()
    }, ms)
    if (signal.aborted) return stop()
    signal.addEventListener("abort", stop, { once: true })
  })
}

interface Job {
  id: string
  status?: string
  urls?: string[]
  unsigned_urls?: string[]
  error?: string | { message?: string }
  usage?: { cost?: number | null }
}

const jobPath = (i: Pick<MediaItem, "kind" | "job">) => (i.kind === "image" ? `/images/jobs/${i.job}` : `/videos/${i.job}`)

/** Asks about a job until it's over. Lost connections are waited out: the job carries on regardless. */
async function untilDone(item: MediaItem, signal: AbortSignal): Promise<Job> {
  const limit = item.at + (item.kind === "image" ? IMAGE_LIMIT_MS : VIDEO_LIMIT_MS)
  // Several can be followed at once, and the site allows each visitor 60 requests a minute.
  let wait = item.kind === "image" ? 3_000 : 5_000
  for (;;) {
    let job: Job | undefined
    try {
      job = await getJson<Job>(jobPath(item), signal)
    } catch (e) {
      if (isAbort(e)) throw e
      // 4xx won't get better by asking again, except being asked to slow down.
      if (e instanceof ApiError && e.status < 500 && e.status !== 429 && e.status !== 408) throw e.status === 404 ? new ApiError("OpenRouter no longer has this (it keeps results for about a day).", 404) : e
    }
    if (job?.status === "completed") return job
    if (job?.status && ["failed", "cancelled", "expired"].includes(job.status)) {
      const why = typeof job.error === "string" ? job.error : job.error?.message
      throw new ApiError(why || (job.status === "expired" ? "It took too long and was stopped. You weren't charged." : "It couldn't be made. Try rewording the description, or another model."), 422)
    }
    if (Date.now() > limit) throw new ApiError("This is taking unusually long. Check again later: it's still being made.", 408)
    await sleep(wait, signal)
    wait = Math.min(wait * 1.4, item.kind === "image" ? 8_000 : 12_000)
  }
}

/** Follows an item's job to the end and saves what comes out. */
async function follow(id: string) {
  const controller = controllers.get(id) ?? new AbortController()
  controllers.set(id, controller)
  const { signal } = controller
  try {
    const item = find(id)!
    edit(id, (i) => {
      i.status = "working"
      i.error = undefined
    })
    const job = await untilDone(item, signal)
    const count = item.kind === "image" ? (job.urls?.length ?? 1) : 1
    // One request can give several pictures: the others get entries of their own.
    const ids = [id]
    if (item.index === undefined)
      for (let n = 1; n < count; n++) {
        const extra: MediaItem = { ...JSON.parse(JSON.stringify(find(id)!)), id: uid(), index: n }
        setGallery("items", (list) => list.flatMap((i) => (i.id === ids.at(-1) ? [i, extra] : [i])))
        ids.push(extra.id)
      }
    edit(id, (i) => (i.index ??= 0))
    const cost = job.usage?.cost ?? undefined
    for (const each of ids) {
      if (cost !== undefined) edit(each, (i) => (i.cost = cost / count))
      await download(each, signal).catch((e) => failed(each, e))
    }
  } catch (e) {
    failed(id, e)
  } finally {
    controllers.delete(id)
  }
}

function failed(id: string, e: unknown) {
  edit(id, (i) => {
    i.status = "error"
    i.progress = undefined
    i.error = isAbort(e) ? "Stopped." : reason(e)
    // A job that's over for good has nothing left to check.
    if (e instanceof ApiError && (e.status === 422 || e.status === 404)) i.job = undefined
  })
}

async function download(id: string, signal: AbortSignal) {
  const item = find(id)!
  edit(id, (i) => (i.status = "saving"))
  for (let attempt = 0; ; attempt++) {
    try {
      const blob = await getBlob(`${jobPath(item)}/content?index=${item.index ?? 0}`, signal, (p) => edit(id, (i) => (i.progress = p)))
      return await keep(id, blob)
    } catch (e) {
      // A finished file can take a moment to be ready to download.
      if (isAbort(e) || attempt >= 3 || (e instanceof ApiError && [401, 403, 410].includes(e.status))) throw e
      await sleep(1_500 * (attempt + 1), signal)
    }
  }
}

/** Saves a finished file on this device, with its size and a small copy for the gallery. */
async function keep(id: string, blob: Blob) {
  const item = find(id)
  // Removed while it was downloading.
  if (!item) return
  const expected = item.kind === "video" ? "video/" : "image/"
  if (!blob.size || (blob.type && !blob.type.startsWith(expected) && blob.type !== "application/octet-stream")) throw new ApiError("What came back wasn't a " + item.kind + ". Try again.", 502)
  // Browsers go by the type when playing a saved file, and some hosts leave it out.
  const file = blob.type.startsWith(expected) ? blob : new Blob([blob], { type: item.kind === "video" ? "video/mp4" : "image/png" })
  try {
    await set(blobKey(id), file)
  } catch {
    throw new ApiError("There isn't room on this device to save it. Delete some older ones, then check again.", 507)
  }
  void navigator.storage?.persist?.().catch(() => {})
  const seen = await (item.kind === "video" ? videoFacts(file) : imageFacts(file)).catch(() => undefined)
  edit(id, (i) => Object.assign(i, { status: "done", job: undefined, progress: undefined, error: undefined, type: file.type, size: file.size, ...seen }))
}

const THUMB = 420
function shrink(source: CanvasImageSource, width: number, height: number) {
  const k = Math.min(1, THUMB / Math.max(width, height))
  const c = document.createElement("canvas")
  c.width = Math.max(1, Math.round(width * k))
  c.height = Math.max(1, Math.round(height * k))
  c.getContext("2d")!.drawImage(source, 0, 0, c.width, c.height)
  return c.toDataURL("image/webp", 0.75)
}

async function imageFacts(blob: Blob) {
  const url = URL.createObjectURL(blob)
  try {
    const img = new Image()
    img.src = url
    await img.decode()
    const width = img.naturalWidth || 1024
    const height = img.naturalHeight || 1024
    return { width, height, thumb: shrink(img, width, height) }
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** Plays a video just far enough to read a frame from it. `at` is in seconds; negative counts from the end. */
export async function videoFrame<T>(blob: Blob, at: number, use: (v: HTMLVideoElement) => T | Promise<T>): Promise<T> {
  const url = URL.createObjectURL(blob)
  const v = document.createElement("video")
  v.muted = true
  v.playsInline = true
  v.preload = "auto"
  const event = (name: string) =>
    new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("This browser couldn't open the video.")), 15_000)
      v.addEventListener(name, () => (clearTimeout(timer), resolve()), { once: true })
      v.addEventListener("error", () => (clearTimeout(timer), reject(new Error("This browser can't play this kind of video."))), { once: true })
    })
  try {
    const ready = event("loadeddata")
    v.src = url
    await ready
    const seeked = event("seeked")
    v.currentTime = Math.max(0, at < 0 ? v.duration + at : Math.min(at, v.duration / 2))
    await seeked
    return await use(v)
  } finally {
    v.removeAttribute("src")
    v.load()
    URL.revokeObjectURL(url)
  }
}

const videoFacts = (blob: Blob) =>
  videoFrame(blob, 0.2, (v) => ({ width: v.videoWidth, height: v.videoHeight, seconds: Math.round(v.duration * 10) / 10, thumb: shrink(v, v.videoWidth, v.videoHeight) }))

/** The last moment of a video as a picture, to start the next one from. */
export const lastFrame = (blob: Blob) =>
  videoFrame(blob, -0.05, (v) => {
    const c = document.createElement("canvas")
    c.width = v.videoWidth
    c.height = v.videoHeight
    c.getContext("2d")!.drawImage(v, 0, 0)
    return new Promise<Blob>((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error("Couldn't read the last frame."))), "image/jpeg", 0.92))
  })

function add(kind: MediaItem["kind"], prompt: string, model: { id: string; name: string }, options: SavedOptions) {
  const item: MediaItem = { id: uid(), kind, prompt, model: model.id, modelName: model.name, at: Date.now(), status: "starting", options: JSON.parse(JSON.stringify(options)) }
  setGallery("items", (list) => [item, ...list])
  save()
  return item.id
}

interface ImageAnswer {
  data?: { b64_json?: string; url?: string; media_type?: string }[]
  usage?: { cost?: number | null }
}

const fromBase64 = (data: string, type = "image/png") => new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], { type })

/** Pictures made while the connection stays open: for edits (jobs don't take pictures) and accounts without jobs. */
export async function imagesNow(body: Record<string, unknown>, signal?: AbortSignal): Promise<{ blobs: Blob[]; cost?: number }> {
  const res = await postJson<ImageAnswer>("/images", body, signal)
  const blobs = (res.data ?? []).filter((d) => d.b64_json).map((d) => fromBase64(d.b64_json!, d.media_type))
  if (!blobs.length) throw new ApiError("The model answered without a picture. Try rewording it, or another model.", 422)
  return { blobs, cost: res.usage?.cost ?? undefined }
}

async function direct(id: string, body: Record<string, unknown>) {
  const controller = new AbortController()
  controllers.set(id, controller)
  try {
    edit(id, (i) => (i.status = "working"))
    const { blobs, cost } = await imagesNow(body, controller.signal)
    const { options, prompt, model, modelName } = find(id)!
    for (const [n, blob] of blobs.entries()) {
      const target = n ? add("image", prompt, { id: model, name: modelName }, options) : id
      if (cost !== undefined) edit(target, (i) => (i.cost = cost / blobs.length))
      await keep(target, blob)
    }
  } catch (e) {
    failed(id, e)
  } finally {
    controllers.delete(id)
  }
}

/** Starts making pictures; they appear in the gallery as they're done. */
export function createImages(model: ImageModel, options: ImageOptions) {
  const { references, ...saved } = options
  return Promise.all(
    imageRequests(model, options).map(async (body) => {
      const id = add("image", options.prompt, model, { ...saved, count: 1 })
      // Free models' jobs can't be collected on a locked device, and jobs don't take pictures.
      if (references?.length || model.free) return direct(id, body)
      try {
        const job = await postJson<Job>("/images/jobs", body)
        edit(id, (i) => (i.job = job.id))
      } catch (e) {
        // Not every account has jobs (400/404): make it while waiting instead. Nothing was started.
        if (e instanceof ApiError && (e.status === 400 || e.status === 404)) return direct(id, body)
        return failed(id, e)
      }
      return follow(id)
    }),
  )
}

export async function createVideo(model: VideoModel, options: VideoOptions) {
  const { first, last, ...saved } = options
  const id = add("video", options.prompt, model, saved)
  try {
    const job = await postJson<Job>("/videos", videoRequest(model, options))
    if (!job.id) throw new ApiError("OpenRouter didn't start the video. Try again.", 502)
    edit(id, (i) => (i.job = job.id))
  } catch (e) {
    return failed(id, e)
  }
  return follow(id)
}

/** Looks again at one that stopped being followed (a lost connection, a full device, a long wait). */
export function checkAgain(id: string) {
  const i = find(id)
  if (!i?.job || controllers.has(id)) return
  // Start the time limit over.
  edit(id, (x) => (x.at = Date.now()))
  void follow(id)
}

/** Keeps a picture made elsewhere in the app (an edit) with the rest. */
export async function addPicture(blob: Blob, prompt: string, model: { id: string; name: string }, cost?: number) {
  await restoreGallery()
  const id = add("image", prompt, model, { prompt })
  if (cost !== undefined) edit(id, (i) => (i.cost = cost))
  await keep(id, blob).catch((e) => failed(id, e))
  return id
}

export async function removeMedia(id: string) {
  controllers.get(id)?.abort()
  setGallery("items", (list) => list.filter((i) => i.id !== id))
  save()
  await del(blobKey(id)).catch(() => {})
}

let restoring: Promise<void> | undefined
/** Loads the gallery once, and goes back to following anything still being made. */
export function restoreGallery() {
  restoring ??= (async () => {
    const saved = await get<MediaItem[]>(KEY).catch(() => undefined)
    if (saved) setGallery("items", reconcile([...gallery.items, ...saved]))
    loaded = true
    for (const i of [...gallery.items]) {
      if (!active(i) || controllers.has(i.id)) continue
      if (i.job) void follow(i.id)
      else edit(i.id, (x) => Object.assign(x, { status: "error", error: "The app closed before this was finished." }))
    }
  })()
  return restoring
}
