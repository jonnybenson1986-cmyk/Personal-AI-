// Pure helpers for the audio AI (media-ai.ts): which models can transcribe, and wrapping raw
// voice audio as a .wav. Unit tested.
import type { OpenRouterModel } from "./models"

const isFree = (m: OpenRouterModel) => m.id.endsWith(":free") && m.pricing?.prompt === "0" && m.pricing?.completion === "0"

export interface ListenModel {
  id: string
  name: string
  free: boolean
  /** A chat model that can hear, asked to write down what it hears, rather than a transcriber. */
  chat: boolean
}

/** What can turn speech into text here: free chat models that take audio, then (once unlocked) the transcribers. */
export function listenModelsFrom(chat: OpenRouterModel[], dedicated: { id: string; name?: string }[], paid: boolean): ListenModel[] {
  const name = (m: { id: string; name?: string }) => (m.name ?? m.id).replace(/\s*\(free\)\s*$/i, "")
  const free = chat.filter((m) => isFree(m) && m.architecture?.input_modalities?.includes("audio")).map((m) => ({ id: m.id, name: name(m), free: true, chat: true }))
  const rest = paid ? dedicated.filter((m) => !m.id.endsWith(":batch")).map((m) => ({ id: m.id, name: name(m), free: false, chat: false })) : []
  return [...free, ...rest.sort((a, b) => a.name.localeCompare(b.name))]
}

/** 16-bit mono PCM (what OpenRouter's voice models stream) as a .wav file. */
export function pcmToWav(pcm: Uint8Array, rate = 24_000) {
  const out = new Uint8Array(44 + pcm.length)
  const v = new DataView(out.buffer)
  const text = (at: number, s: string) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)))
  text(0, "RIFF")
  v.setUint32(4, 36 + pcm.length, true)
  text(8, "WAVE")
  text(12, "fmt ")
  v.setUint32(16, 16, true)
  v.setUint16(20, 1, true)
  v.setUint16(22, 1, true)
  v.setUint32(24, rate, true)
  v.setUint32(28, rate * 2, true)
  v.setUint16(32, 2, true)
  v.setUint16(34, 16, true)
  text(36, "data")
  v.setUint32(40, pcm.length, true)
  out.set(pcm, 44)
  return new Blob([out], { type: "audio/wav" })
}

