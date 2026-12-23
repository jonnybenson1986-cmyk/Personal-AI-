import assert from "node:assert/strict"
import { test } from "node:test"
import { listenModelsFrom, pcmToWav } from "../src/lib/mediaops.ts"

const list = [
  { id: "google/gemini-image", pricing: { prompt: "0.0000003", completion: "0.0000025" }, architecture: { input_modalities: ["text", "image"], output_modalities: ["image", "text"] } },
  { id: "openai/gpt-audio", pricing: { prompt: "0.0000025", completion: "0.00001" }, architecture: { input_modalities: ["text", "audio"], output_modalities: ["text", "audio"] } },
  { id: "google/lyria-3-clip-preview", pricing: { prompt: "0", completion: "0" }, architecture: { input_modalities: ["text"], output_modalities: ["audio"] } },
  { id: "nvidia/omni:free", pricing: { prompt: "0", completion: "0" }, architecture: { input_modalities: ["text", "audio"], output_modalities: ["text"] } },
  { id: "google/gemini-flash", pricing: { prompt: "0.0000001", completion: "0.0000004" }, architecture: { input_modalities: ["text", "audio"], output_modalities: ["text"] } },
  { id: "meta/llama:free", pricing: { prompt: "0", completion: "0" } },
]

const dedicated = [{ id: "openai/whisper-1", name: "OpenAI: Whisper 1" }, { id: "mistral/x:batch" }, { id: "deepgram/nova-3", name: "Deepgram: Nova 3" }]

test("locked devices can still transcribe, with a free model that hears", () => {
  assert.deepEqual(listenModelsFrom(list, dedicated, false), [{ id: "nvidia/omni:free", name: "nvidia/omni:free", free: true, chat: true }])
})

test("unlocked devices get the transcribers too, free first, without the batch-only ones", () => {
  assert.deepEqual(listenModelsFrom(list, dedicated, true).map((m) => [m.id, m.chat]), [["nvidia/omni:free", true], ["deepgram/nova-3", false], ["openai/whisper-1", false]])
})

test("streamed voice audio becomes a playable 24 kHz mono WAV", async () => {
  const wav = new Uint8Array(await pcmToWav(new Uint8Array([1, 0, 2, 0])).arrayBuffer())
  const text = (a: number, b: number) => String.fromCharCode(...wav.slice(a, b))
  assert.equal(text(0, 4), "RIFF")
  assert.equal(text(8, 12), "WAVE")
  const v = new DataView(wav.buffer)
  assert.equal(v.getUint32(24, true), 24_000)
  assert.equal(v.getUint16(22, true), 1)
  assert.equal(v.getUint32(40, true), 4)
  assert.equal(wav.length, 48)
})
