import { createEffect, createMemo, createResource, createSignal, For, onCleanup, onMount, Show } from "solid-js"
import { del, get, set } from "idb-keyval"
import {
  append,
  changeSpeed,
  type Clip,
  clipLength,
  cut,
  duration,
  encodeWav,
  fade,
  formatTime,
  gain,
  insertSilence,
  normalize,
  reverse,
  toMono,
  trim,
  waveform,
} from "../../lib/audioops"
import { download } from "../../lib/canvas"
import { loadListeners, loadVoices, speak, transcribe } from "../../lib/media-ai"
import { reason } from "../../lib/openrouter"
import { paidModels } from "../../lib/providers"
import { settings } from "../../lib/store"
import { Enhance } from "../Enhance"
import { Choice, MediaModel, useMediaModel } from "./controls"
import { IconMenu, IconMic, IconPause, IconPlay, IconRedo, IconScissors, IconUndo } from "../icons"

const SAVE_KEY = "audio:last"
let context: AudioContext | undefined
const audio = () => (context ??= new AudioContext())

async function decode(data: Blob): Promise<Clip> {
  const buffer = await audio().decodeAudioData(await data.arrayBuffer())
  return { rate: buffer.sampleRate, channels: Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i).slice()) }
}

function toBuffer(c: Clip) {
  const buffer = audio().createBuffer(c.channels.length, Math.max(1, clipLength(c)), c.rate)
  c.channels.forEach((d, i) => buffer.copyToChannel(d as Float32Array<ArrayBuffer>, i))
  return buffer
}

export default function AudioEditor(props: { onMenu: () => void }) {
  const [clip, setClip] = createSignal<Clip>()
  const [name, setName] = createSignal("recording")
  const [past, setPast] = createSignal<Clip[]>([])
  const [future, setFuture] = createSignal<Clip[]>([])
  const [sel, setSel] = createSignal<[number, number]>()
  const [head, setHead] = createSignal(0)
  const [playing, setPlaying] = createSignal(false)
  const [recording, setRecording] = createSignal<MediaRecorder>()
  const [error, setError] = createSignal<string>()
  const [busy, setBusy] = createSignal<string>()
  const [transcript, setTranscript] = createSignal<string>()
  const [ttsText, setTtsText] = createSignal("")
  const [voice, setVoice] = createSignal("")
  const [speed, setSpeed] = createSignal(1)
  const [directions, setDirections] = createSignal("")
  // Reload when paid models are unlocked or locked on this device.
  const paid = () => String(paidModels(settings))
  const [voices] = createResource(paid, loadVoices)
  const [listeners] = createResource(paid, loadListeners)
  const speakers = () => (voices.error ? [] : (voices() ?? []))
  const hearing = () => (listeners.error ? [] : (listeners() ?? []))
  const speaker = useMediaModel("voice", speakers, (l) => l[0])
  const listener = useMediaModel("listen", hearing, (l) => l[0])
  let controller: AbortController | undefined
  let canvas!: HTMLCanvasElement
  let picker!: HTMLInputElement
  let adder!: HTMLInputElement
  let source: AudioBufferSourceNode | undefined
  let frame = 0

  // Each voice model has voices of its own.
  createEffect(() => {
    const list = speaker()?.voices ?? []
    if (!list.includes(voice())) setVoice(list[0] ?? "")
  })

  onMount(async () => {
    const saved = await get<{ name: string; wav: Blob }>(SAVE_KEY).catch(() => undefined)
    if (saved && !clip()) {
      setName(saved.name)
      setClip(await decode(saved.wav).catch(() => undefined))
    }
  })
  onCleanup(() => {
    stop()
    recording()?.stop()
    controller?.abort()
  })

  let saveTimer: ReturnType<typeof setTimeout> | undefined
  createEffect(() => {
    const c = clip()
    clearTimeout(saveTimer)
    saveTimer = setTimeout(() => {
      if (c) void set(SAVE_KEY, { name: name(), wav: new Blob([encodeWav(c) as Uint8Array<ArrayBuffer>], { type: "audio/wav" }) }).catch(() => {})
    }, 800)
  })

  /** Applies an edit with undo. With no selection it covers the whole clip. */
  function edit(fn: (c: Clip, a: number, b: number) => Clip, keepSelection = true) {
    const c = clip()
    if (!c) return
    stop()
    const [a, b] = sel() ?? [0, clipLength(c)]
    setPast((p) => [...p.slice(-19), c])
    setFuture([])
    const next = fn(c, a, b)
    setClip(next)
    if (!keepSelection || !sel()) setSel(undefined)
    setHead(Math.min(head(), clipLength(next)))
  }

  function undo() {
    const p = past()
    if (!p.length) return
    stop()
    setFuture((f) => [clip()!, ...f])
    setClip(p[p.length - 1])
    setPast(p.slice(0, -1))
    setSel(undefined)
  }

  function redo() {
    const f = future()
    if (!f.length) return
    stop()
    setPast((p) => [...p, clip()!])
    setClip(f[0])
    setFuture(f.slice(1))
    setSel(undefined)
  }

  async function load(file: Blob, label: string, mode: "replace" | "append" = "replace") {
    setError(undefined)
    try {
      const next = await decode(file)
      stop()
      if (mode === "append" && clip()) {
        const c = clip()!
        const resampled = next.rate === c.rate ? next : changeSpeed({ ...next, rate: c.rate }, next.rate / c.rate)
        setPast((p) => [...p.slice(-19), c])
        setClip(append(c, { ...resampled, rate: c.rate }))
      } else {
        if (clip()) setPast((p) => [...p.slice(-19), clip()!])
        setClip(next)
        setName(label.replace(/\.[^.]+$/, ""))
        setHead(0)
      }
      setFuture([])
      setSel(undefined)
      setTranscript(undefined)
    } catch {
      setError("That file couldn't be opened as audio.")
    }
  }

  async function record() {
    if (recording()) return recording()!.stop()
    setError(undefined)
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const recorder = new MediaRecorder(stream)
      const chunks: Blob[] = []
      recorder.ondataavailable = (e) => chunks.push(e.data)
      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop())
        setRecording(undefined)
        void load(new Blob(chunks, { type: recorder.mimeType }), `recording-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-")}`, clip() ? "append" : "replace")
      }
      recorder.start()
      setRecording(recorder)
    } catch {
      setError("Microphone access was blocked. Allow it in your browser settings to record.")
    }
  }

  function stop() {
    cancelAnimationFrame(frame)
    try {
      source?.stop()
    } catch {
      // Already stopped.
    }
    source = undefined
    setPlaying(false)
  }

  function play() {
    const c = clip()
    if (!c) return
    if (playing()) return stop()
    void audio().resume()
    const [a, b] = sel() ?? [head() >= clipLength(c) ? 0 : head(), clipLength(c)]
    source = audio().createBufferSource()
    source.buffer = toBuffer(c)
    source.connect(audio().destination)
    const started = audio().currentTime
    source.start(0, a / c.rate, (b - a) / c.rate)
    source.onended = () => {
      if (source) stop()
    }
    setPlaying(true)
    const tick = () => {
      setHead(Math.min(b, a + Math.round((audio().currentTime - started) * c.rate)))
      frame = requestAnimationFrame(tick)
    }
    tick()
  }

  // Waveform: computed once per clip and canvas width, redrawn on selection/playhead moves.
  const [width, setWidth] = createSignal(800)
  onMount(() => {
    const observer = new ResizeObserver(() => setWidth(Math.max(200, Math.round(canvas.clientWidth))))
    observer.observe(canvas)
    onCleanup(() => observer.disconnect())
  })
  const peaks = createMemo(() => (clip() ? waveform(clip()!, width()) : []))
  createEffect(() => {
    const c = clip()
    const w = width()
    const dpr = devicePixelRatio || 1
    const h = canvas.clientHeight || 160
    canvas.width = w * dpr
    canvas.height = h * dpr
    const g = canvas.getContext("2d")!
    g.scale(dpr, dpr)
    const style = getComputedStyle(canvas)
    g.clearRect(0, 0, w, h)
    if (!c) return
    const n = clipLength(c) || 1
    const s = sel()
    if (s) {
      g.fillStyle = style.getPropertyValue("--sel") || "rgba(100,103,242,0.18)"
      g.fillRect((s[0] / n) * w, 0, ((s[1] - s[0]) / n) * w, h)
    }
    g.fillStyle = style.getPropertyValue("--wave") || "#6467f2"
    peaks().forEach(([lo, hi], x) => {
      const y1 = h / 2 - hi * (h / 2 - 4)
      const y2 = h / 2 - lo * (h / 2 - 4)
      g.fillRect(x, y1, 1, Math.max(1, y2 - y1))
    })
    g.fillStyle = style.getPropertyValue("--head") || "#e5484d"
    g.fillRect((head() / n) * w, 0, 2, h)
  })

  let dragFrom: number | undefined
  let moved = false
  const sampleAt = (e: PointerEvent) => {
    const r = canvas.getBoundingClientRect()
    return Math.round(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * clipLength(clip()!))
  }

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

  const runTranscribe = () =>
    withAI("Transcribing…", async (signal) => {
      const c = clip()!
      const [a, b] = sel() ?? [0, clipLength(c)]
      const text = await transcribe(
        trim(c, a, b),
        listener()!,
        // Shown as it goes, so a long recording isn't a long wait and nothing's lost if one part fails.
        (soFar, part, parts) => {
          setTranscript(soFar)
          if (part < parts) setBusy(`Transcribing… part ${part + 1} of ${parts}`)
        },
        signal,
      )
      if (!text) setError("No speech was heard in that recording.")
    })

  const runSpeak = (mode: "replace" | "append") =>
    withAI("Making speech…", async (signal) => {
      const parts = await speak(ttsText().trim(), speaker()!, { voice: voice(), speed: speed(), directions: directions() }, signal)
      for (const [i, part] of parts.entries()) await load(part, "speech", i ? "append" : mode)
    })

  const selLabel = () => {
    const c = clip()
    const s = sel()
    if (!c) return ""
    if (!s) return `${formatTime(head() / c.rate)} / ${formatTime(duration(c))}`
    return `Selected ${formatTime(s[0] / c.rate)} – ${formatTime(s[1] / c.rate)} (${((s[1] - s[0]) / c.rate).toFixed(2)}s)`
  }

  return (
    <div class="tool-view">
      <header class="topbar tool-top">
        <button class="icon-button mobile-only" aria-label="Open sidebar" onClick={props.onMenu}>
          <IconMenu />
        </button>
        <strong class="tool-title">Audio</strong>
        <Show when={clip()}>
          <input class="name-input" value={name()} onChange={(e) => setName(e.currentTarget.value || "audio")} aria-label="File name" />
        </Show>
        <span class="spacer" />
        <button class="icon-button" title="Undo" aria-label="Undo" disabled={!past().length} onClick={undo}>
          <IconUndo />
        </button>
        <button class="icon-button" title="Redo" aria-label="Redo" disabled={!future().length} onClick={redo}>
          <IconRedo />
        </button>
        <Show when={clip()}>
          <button class="button primary small-button" onClick={() => download(`${name()}.wav`, new Blob([encodeWav(clip()!) as Uint8Array<ArrayBuffer>], { type: "audio/wav" }))}>
            Export WAV
          </button>
        </Show>
      </header>
      <div class="tool-body audio-body">
        <div class="tool-actions">
          <button class="button ghost" onClick={() => picker.click()}>
            Open audio
          </button>
          <button class={`button ${recording() ? "danger-solid" : "ghost"}`} onClick={() => void record()}>
            <IconMic /> {recording() ? "Stop recording" : clip() ? "Record more" : "Record"}
          </button>
          <Show when={clip()}>
            <button class="button ghost" onClick={() => adder.click()}>
              Add audio to end
            </button>
            <button
              class="button ghost"
              onClick={async () => {
                if (!confirm("Close this audio? Export it first if you want to keep it.")) return
                stop()
                setClip(undefined)
                setPast([])
                setFuture([])
                setSel(undefined)
                await del(SAVE_KEY).catch(() => {})
              }}
            >
              Close
            </button>
          </Show>
          <input ref={picker} type="file" accept="audio/*,video/*" hidden onChange={(e) => e.currentTarget.files?.[0] && void load(e.currentTarget.files[0], e.currentTarget.files[0].name).then(() => (picker.value = ""))} />
          <input ref={adder} type="file" accept="audio/*,video/*" hidden onChange={(e) => e.currentTarget.files?.[0] && void load(e.currentTarget.files[0], name(), "append").then(() => (adder.value = ""))} />
        </div>
        <Show when={error()}>
          <div class="notice error">{error()}</div>
        </Show>
        <div class={`wave-box ${clip() ? "" : "empty"}`}>
          <canvas
            ref={canvas}
            class="wave"
            onPointerDown={(e) => {
              if (!clip()) return
              canvas.setPointerCapture(e.pointerId)
              dragFrom = sampleAt(e)
              moved = false
            }}
            onPointerMove={(e) => {
              if (dragFrom === undefined) return
              const at = sampleAt(e)
              if (Math.abs(at - dragFrom) > clipLength(clip()!) / 400) moved = true
              if (moved) setSel([Math.min(dragFrom, at), Math.max(dragFrom, at)])
            }}
            onPointerUp={(e) => {
              if (dragFrom === undefined) return
              if (!moved) {
                stop()
                setSel(undefined)
                setHead(sampleAt(e))
              }
              dragFrom = undefined
            }}
          />
          <Show when={!clip()}>
            <div class="wave-empty muted">{recording() ? "Recording… tap Stop recording when you're done." : "Open an audio file or record from your microphone."}</div>
          </Show>
        </div>
        <Show when={clip()}>
          <div class="transport">
            <button class="play" aria-label={playing() ? "Pause" : "Play"} onClick={play}>
              {playing() ? <IconPause /> : <IconPlay />}
            </button>
            <span class="small-text transport-time">{selLabel()}</span>
            <Show when={sel()}>
              <button class="code-action" onClick={() => setSel(undefined)}>
                Clear selection
              </button>
            </Show>
          </div>
          <p class="muted small-text">Drag across the waveform to select part of it; tap to move the playhead. Edits apply to the selection, or to everything when nothing is selected.</p>
          <div class="tool-grid">
            <button class="tool-btn" disabled={!sel()} onClick={() => edit(trim, false)}>
              <IconScissors /> Keep selection
            </button>
            <button class="tool-btn" disabled={!sel()} onClick={() => edit(cut, false)}>
              <IconScissors /> Delete selection
            </button>
            <button class="tool-btn" onClick={() => edit((c, a, b) => fade(c, a, b, "in"))}>
              Fade in
            </button>
            <button class="tool-btn" onClick={() => edit((c, a, b) => fade(c, a, b, "out"))}>
              Fade out
            </button>
            <button class="tool-btn" onClick={() => edit((c, a, b) => gain(c, a, b, 3))}>
              Louder (+3 dB)
            </button>
            <button class="tool-btn" onClick={() => edit((c, a, b) => gain(c, a, b, -3))}>
              Quieter (−3 dB)
            </button>
            <button class="tool-btn" onClick={() => edit(normalize)}>
              Normalize
            </button>
            <button class="tool-btn" onClick={() => edit((c, a, b) => gain(c, a, b, -120))}>
              Mute
            </button>
            <button class="tool-btn" onClick={() => edit(reverse)}>
              Reverse
            </button>
            <button class="tool-btn" onClick={() => edit((c) => changeSpeed(c, 1.25), false)}>
              Faster (1.25×)
            </button>
            <button class="tool-btn" onClick={() => edit((c) => changeSpeed(c, 0.8), false)}>
              Slower (0.8×)
            </button>
            <button class="tool-btn" onClick={() => edit((c) => insertSilence(c, sel()?.[0] ?? head(), 1), false)}>
              Insert 1s silence
            </button>
            <Show when={clip()!.channels.length > 1}>
              <button class="tool-btn" onClick={() => edit(toMono)}>
                Make mono
              </button>
            </Show>
          </div>
        </Show>
        <section class="ai-box">
          <h3>Speech to text</h3>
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
          <Show when={hearing().length} fallback={<p class="muted small-text">{listeners.loading ? "Loading…" : "Nothing can transcribe right now. Check your connection and reopen this screen."}</p>}>
            <div class="ai-row">
              <button class="button ghost" disabled={!clip() || !listener() || !!busy()} onClick={() => void runTranscribe()}>
                Transcribe {sel() ? "selection" : ""}
              </button>
              <span class="small-text muted">{clip() ? "Turns speech into text. Long recordings are done in parts." : "Open or record something to turn its speech into text."}</span>
            </div>
            <MediaModel label="Listens with" use="listen" models={hearing()} />
          </Show>
          <Show when={transcript()}>
            <div class="transcript">
              <p>{transcript()}</p>
              <div class="ai-row">
                <button class="button ghost small-button" onClick={() => void navigator.clipboard.writeText(transcript()!)}>
                  Copy
                </button>
                <button class="button ghost small-button" onClick={() => download(`${name()}.txt`, transcript()!)}>
                  Download
                </button>
              </div>
            </div>
          </Show>
        </section>
        <section class="ai-box ask">
          <h3>Text to speech</h3>
          <Show when={speakers().length} fallback={<p class="muted small-text">{voices.loading ? "Loading…" : "No voices are available right now. Unlock paid models in Settings → AI for more."}</p>}>
            <textarea class="text-input" rows={3} placeholder="Type something for an AI voice to say…" aria-label="Text to say" value={ttsText()} onInput={(e) => setTtsText(e.currentTarget.value)} />
            <div class="ai-row">
              <button class="button primary" disabled={!ttsText().trim() || !speaker() || !!busy()} onClick={() => void runSpeak("replace")}>
                Make speech
              </button>
              <Show when={clip()}>
                <button class="button ghost" disabled={!ttsText().trim() || !speaker() || !!busy()} onClick={() => void runSpeak("append")}>
                  Add to end
                </button>
              </Show>
              <span class="small-text muted">{speaker()?.free ? "Free" : "Paid"}</span>
              <span class="spacer" />
              <Enhance kind="speech" text={ttsText()} onText={setTtsText} onError={setError} />
            </div>
            <MediaModel label="Voice model" use="voice" models={speakers()} />
            <Show when={speaker()?.voices.length}>
              <label class="choice">
                <span class="choice-label">Voice</span>
                <select class="text-input" value={voice()} onChange={(e) => setVoice(e.currentTarget.value)}>
                  <For each={speaker()!.voices}>
                    {(v) => (
                      <option value={v} selected={v === voice()}>
                        {v}
                      </option>
                    )}
                  </For>
                </select>
              </label>
            </Show>
            <Show when={speaker()?.speed}>
              {(r) => <Choice label="Speed" value={speed()} options={[0.75, 1, 1.25, 1.5].filter((v) => v >= r()[0] && v <= r()[1]).map((v) => ({ value: v, label: `${v}×` }))} onChange={(v) => setSpeed(v ?? 1)} />}
            </Show>
            <Show when={speaker()?.directions}>
              <label class="choice">
                <span class="choice-label">How to say it</span>
                <input class="text-input" placeholder="e.g. warm and slow, like a bedtime story" value={directions()} onInput={(e) => setDirections(e.currentTarget.value)} />
              </label>
            </Show>
          </Show>
        </section>
      </div>
    </div>
  )
}


