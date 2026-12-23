import assert from "node:assert/strict"
import { test } from "node:test"
import { creators, defaultImageModel, dollars, editors, fullPrompt, imageModelsFrom, imagePrice, imageRequests, speechParts, videoModelsFrom, videoPrice, videoRequest, voiceModelsFrom } from "../src/lib/mediaspec.ts"

// Entries as OpenRouter's lists give them.
const range = (min: number, max: number) => ({ type: "range", min, max })
const choice = (...values: string[]) => ({ type: "enum", values })
const images = imageModelsFrom(
  [
    { id: "openai/gpt-image-2", name: "OpenAI: GPT Image 2", supported_parameters: { aspect_ratio: choice("1:1", "16:9"), quality: choice("auto", "low", "high"), n: range(1, 10), input_references: range(0, 16), background: choice("auto", "transparent"), output_format: choice("png") } },
    { id: "google/gemini-3.1-flash-image", name: "Google: Nano Banana 2", supported_parameters: { aspect_ratio: choice("1:1", "16:9"), resolution: choice("1K", "2K", "4K"), n: range(1, 1), input_references: range(0, 14) } },
    { id: "krea/k3-edit", name: "Krea: K3 Edit", supported_parameters: { input_references: range(1, 8) } },
    { id: "recraft/remove-background", name: "Recraft: Remove Background", supported_parameters: { input_references: range(1, 1) } },
    { id: "recraft/v4-vector", name: "Recraft: V4 Vector", supported_parameters: { n: range(1, 6), input_references: range(0, 1), seed: { type: "boolean" } } },
  ],
  true,
)
const model = (id: string) => images.find((m) => m.id === id)!

test("picture models are sorted into ones that create and ones that edit", () => {
  assert.deepEqual(creators(images).map((m) => m.id).sort(), ["google/gemini-3.1-flash-image", "openai/gpt-image-2", "recraft/v4-vector"])
  assert.deepEqual(editors(images).map((m) => m.id).sort(), ["google/gemini-3.1-flash-image", "krea/k3-edit", "openai/gpt-image-2"])
  assert.equal(defaultImageModel(creators(images))!.id, "google/gemini-3.1-flash-image")
  // Locked devices are offered only free ones.
  assert.deepEqual(imageModelsFrom([{ id: "a/b" }, { id: "a/b:free" }], false).map((m) => m.id), ["a/b:free"])
})

test("a picture request only carries what the model takes", () => {
  const [body] = imageRequests(model("google/gemini-3.1-flash-image"), { prompt: "A cat ", style: "watercolour", avoid: "text, hats.", aspect: "16:9", resolution: "2K", quality: "high", transparent: true, seed: 4 })
  assert.deepEqual(Object.keys(body).sort(), ["aspect_ratio", "model", "prompt", "resolution"])
  assert.match(String(body.prompt), /^A cat\n\nStyle: a loose watercolour.*\n\nLeave out: text, hats\.$/s)
  assert.equal(imageRequests(model("google/gemini-3.1-flash-image"), { prompt: "x", aspect: "7:3" })[0].aspect_ratio, undefined)
  assert.equal(imageRequests(model("openai/gpt-image-2"), { prompt: "x", transparent: true })[0].background, "transparent")
  assert.equal(imageRequests(model("recraft/remove-background"), { prompt: "", references: ["data:a", "data:b"] })[0].prompt, "Remove the background.")
  assert.deepEqual(imageRequests(model("recraft/remove-background"), { prompt: "", references: ["data:a", "data:b"] })[0].input_references, [{ type: "image_url", image_url: { url: "data:a" } }])
})

test("several pictures come from one request, or several when the model makes one at a time", () => {
  assert.deepEqual(imageRequests(model("openai/gpt-image-2"), { prompt: "x", count: 3 }).map((b) => b.n), [3])
  assert.equal(imageRequests(model("google/gemini-3.1-flash-image"), { prompt: "x", count: 3 }).length, 3)
  assert.deepEqual(imageRequests({ ...model("recraft/v4-vector"), most: 1 }, { prompt: "x", count: 2, seed: 7 }).map((b) => b.seed), [7, 8])
  assert.equal(imageRequests(model("openai/gpt-image-2"), { prompt: "x", count: 99 })[0].n, 4)
  assert.equal(fullPrompt("just this"), "just this")
})

test("picture prices: by size and quality, by tokens for Google, unknown otherwise", () => {
  const line = (variant: string | undefined, cost_usd: number, unit = "image") => ({ billable: "output_image", unit, cost_usd, variant })
  const flux = [line("low_1k", 0.01), line("low_2k", 0.03), line("high_1k", 0.04), line("high_2k", 0.08)]
  assert.equal(imagePrice("flux", flux, { resolution: "2K", quality: "low" }), 0.03)
  assert.equal(imagePrice("flux", flux, {}), 0.04) // could be either: the higher
  assert.equal(imagePrice("seedream", [line(undefined, 0.04)], {}), 0.04)
  assert.equal(imagePrice("google/x", [line(undefined, 0.00006, "token")], { resolution: "1K" })!.toFixed(3), "0.067")
  assert.equal(imagePrice("openai/x", [line(undefined, 0.00003, "token")], {}), undefined)
  assert.deepEqual([dollars(0.004), dollars(0.0672), dollars(3.2), dollars(24.4)], ["under $0.01", "$0.07", "$3.20", "$24"])
})

const videos = videoModelsFrom([
  { id: "google/veo-3.1", name: "Google: Veo 3.1", supported_durations: [8, 4, 6], supported_resolutions: ["1080p", "720p", "4K"], supported_aspect_ratios: ["16:9", "9:16"], supported_frame_images: ["first_frame", "last_frame"], generate_audio: true, seed: true, required_input_modalities: ["text"], pricing_skus: { duration_seconds_with_audio: "0.40", duration_seconds_with_audio_4k: "0.60", duration_seconds_without_audio: "0.20" } },
  { id: "x-ai/grok", supported_durations: [1, 15], supported_resolutions: ["480p", "720p"], supported_aspect_ratios: ["16:9"], supported_frame_images: ["first_frame"], generate_audio: true, required_input_modalities: [], pricing_skus: { cents_per_image_input: "1", cents_per_video_output_second_480p: "8", cents_per_video_output_second_720p: "14" } },
  { id: "bytedance/seedance", supported_durations: [-1, 5], supported_resolutions: ["720p"], supported_aspect_ratios: ["16:9"], required_input_modalities: ["text"], pricing_skus: { video_tokens: "0.00001" } },
  { id: "tbc/mischief-1", supported_durations: [3], supported_resolutions: ["480p"], supported_frame_images: ["first_frame"], required_input_modalities: ["text", "image"], pricing_skus: {} },
  { id: "bfl/upscale", supported_resolutions: null, required_input_modalities: ["video"] },
  { id: "heygen/avatar", supported_resolutions: ["720p"], required_input_modalities: ["audio"] },
])
const video = (id: string) => videos.find((m) => m.id === id)!

test("video models that need a video or voice track are left out, and options are tidied", () => {
  assert.deepEqual(videos.map((m) => m.id).sort(), ["bytedance/seedance", "google/veo-3.1", "tbc/mischief-1", "x-ai/grok"])
  assert.deepEqual(video("google/veo-3.1").durations, [4, 6, 8])
  assert.deepEqual(video("google/veo-3.1").resolutions, ["720p", "1080p", "4K"])
  assert.deepEqual(video("bytedance/seedance").durations, [5]) // -1 means "you choose"
  assert.equal(video("tbc/mischief-1").needsPicture, true)
})

test("a video request only carries what the model takes, and follows a starting picture's shape", () => {
  assert.deepEqual(videoRequest(video("google/veo-3.1"), { prompt: "Waves", duration: 6, resolution: "720p", aspect: "9:16", audio: false }), { model: "google/veo-3.1", prompt: "Waves", duration: 6, resolution: "720p", aspect_ratio: "9:16", generate_audio: false })
  const framed = videoRequest(video("google/veo-3.1"), { prompt: "Waves", aspect: "9:16", first: "data:1", last: "data:2" })
  assert.equal(framed.aspect_ratio, undefined)
  assert.deepEqual((framed.frame_images as { frame_type: string }[]).map((f) => f.frame_type), ["first_frame", "last_frame"])
  const grok = videoRequest(video("x-ai/grok"), { prompt: "x", duration: 7, first: "data:1", last: "data:2" })
  assert.equal(grok.duration, undefined)
  assert.equal((grok.frame_images as unknown[]).length, 1)
})

test("video prices follow each model's way of charging", () => {
  const veo = video("google/veo-3.1")
  assert.equal(videoPrice(veo, { duration: 8, resolution: "720p", audio: true })!.toFixed(2), "3.20")
  assert.equal(videoPrice(veo, { duration: 8, resolution: "4K", audio: true })!.toFixed(2), "4.80")
  assert.equal(videoPrice(veo, { duration: 8, resolution: "720p", audio: false })!.toFixed(2), "1.60")
  assert.equal(videoPrice(video("x-ai/grok"), { duration: 5, resolution: "720p", first: "x" })!.toFixed(2), "0.71")
  assert.equal(videoPrice(video("bytedance/seedance"), { duration: 5, resolution: "720p", aspect: "16:9" })!.toFixed(2), "1.08")
  assert.equal(videoPrice(video("tbc/mischief-1"), { duration: 3 }), undefined)
})

test("voices: free ones without unlocking, each with its own format, voices and limits", () => {
  const speech = (p: object) => [{ type: "speech", supported_parameters: p as never }]
  const list = [
    { id: "eleven/v3", name: "Eleven v3", input_modalities: [{ type: "text", max_characters: 5000 }], output_modalities: speech({ response_format: choice("mp3", "pcm"), voice: choice("george", "sarah"), speed: range(0.7, 1.2) }) },
    { id: "fish/s3:free", name: "Fish S3 (free)", output_modalities: speech({ response_format: choice("pcm"), voice: { type: "unknown" }, instructions: { type: "unknown" } }) },
  ]
  assert.deepEqual(voiceModelsFrom(list, false), [{ id: "fish/s3:free", name: "Fish S3", free: true, voices: [], format: "pcm", directions: true, most: 4000 }])
  const eleven = voiceModelsFrom(list, true)[1]
  assert.deepEqual([eleven.format, eleven.voices, eleven.speed, eleven.most], ["mp3", ["george", "sarah"], [0.7, 1.2], 5000])
})

test("long text is split where sentences end, losing nothing", () => {
  const text = Array.from({ length: 30 }, (_, i) => `This is sentence number ${i}.`).join(" ")
  const parts = speechParts(text, 200)
  assert.ok(parts.every((p) => p.length <= 200 && p.endsWith(".")))
  assert.equal(parts.join(" "), text)
  assert.deepEqual(speechParts("a".repeat(25), 10), ["a".repeat(10), "a".repeat(10), "a".repeat(5)])
  assert.deepEqual(speechParts("  ", 10), [])
})
