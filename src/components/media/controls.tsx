// The controls shared by the Images, Video and Audio screens.
import { createEffect, createSignal, For, type JSX, onCleanup, Show } from "solid-js"
import { sitePasscode } from "../../lib/route"
import { settings, updateSettings } from "../../lib/store"
import type { Settings } from "../../lib/types"
import { IconImage, IconX } from "../icons"

/** A row of choices, one picked. The empty value means "let the model decide". */
export function Choice<T extends string | number>(props: { label: string; value: T | undefined; options: { value: T; label?: string }[]; auto?: string; onChange: (v: T | undefined) => void }) {
  return (
    <div class="choice" role="radiogroup" aria-label={props.label}>
      <span class="choice-label">{props.label}</span>
      <div class="chips">
        <Show when={props.auto}>
          <button type="button" role="radio" aria-checked={props.value === undefined} class={`chip ${props.value === undefined ? "on" : ""}`} onClick={() => props.onChange(undefined)}>
            {props.auto}
          </button>
        </Show>
        <For each={props.options}>
          {(o) => (
            <button type="button" role="radio" aria-checked={props.value === o.value} class={`chip ${props.value === o.value ? "on" : ""}`} onClick={() => props.onChange(o.value)}>
              {o.label ?? o.value}
            </button>
          )}
        </For>
      </div>
    </div>
  )
}

/** The model for one kind of work; the choice is kept on this device. */
export function MediaModel(props: { label: string; use: keyof NonNullable<Settings["media"]>; models: { id: string; name: string; free: boolean }[] }) {
  return (
    <label class="choice">
      <span class="choice-label">{props.label}</span>
      <select class="text-input" value={settings.media?.[props.use] ?? ""} onChange={(e) => updateSettings({ media: { ...settings.media, [props.use]: e.currentTarget.value } })}>
        <For each={props.models}>
          {(m) => (
            <option value={m.id} selected={m.id === settings.media?.[props.use]}>
              {m.name}
              {m.free ? " · free" : ""}
            </option>
          )}
        </For>
      </select>
    </label>
  )
}

/** The model picked for a kind of work, falling back to a sensible one when there's none (or it's gone). */
export function useMediaModel<T extends { id: string }>(use: keyof NonNullable<Settings["media"]>, models: () => T[] | undefined, first: (list: T[]) => T | undefined) {
  createEffect(() => {
    const list = models()
    if (!list?.length || list.some((m) => m.id === settings.media?.[use])) return
    const pick = first(list)
    if (pick) updateSettings({ media: { ...settings.media, [use]: pick.id } })
  })
  return () => models()?.find((m) => m.id === settings.media?.[use])
}

/** A place for a picture: tap or drop one in, see it, take it out. */
export function PictureSlot(props: { label: string; value: Blob | undefined; onChange: (b: Blob | undefined) => void; onError: (e: string) => void }) {
  let input!: HTMLInputElement
  const [over, setOver] = createSignal(false)
  const [url, setUrl] = createSignal<string>()
  createEffect(() => {
    const next = props.value && URL.createObjectURL(props.value)
    setUrl(next)
    onCleanup(() => next && URL.revokeObjectURL(next))
  })
  const take = (f?: File | null) => {
    if (!f) return
    if (!f.type.startsWith("image/")) return props.onError("That isn't a picture.")
    props.onChange(f)
  }
  return (
    <div
      class={`picture-slot ${over() ? "over" : ""}`}
      onDragOver={(e) => {
        e.preventDefault()
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault()
        setOver(false)
        take(e.dataTransfer?.files[0])
      }}
    >
      <button type="button" class="picture-pick" onClick={() => input.click()} aria-label={props.value ? `Change: ${props.label}` : props.label}>
        <Show
          when={url()}
          fallback={
            <>
              <IconImage /> <span class="small-text">{props.label}</span>
            </>
          }
        >
          <img src={url()} alt={props.label} />
        </Show>
      </button>
      <Show when={props.value}>
        <button type="button" class="remove" aria-label={`Remove: ${props.label}`} onClick={() => props.onChange(undefined)}>
          <IconX />
        </button>
      </Show>
      <input ref={input} type="file" accept="image/*" hidden onChange={(e) => (take(e.currentTarget.files?.[0]), (input.value = ""))} />
    </div>
  )
}

/** Shown when a feature needs paid models and this device doesn't have them. */
export function NeedsPaid(props: { title?: string; children: JSX.Element }) {
  return (
    <div class="needs-paid">
      <Show when={props.title}>
        <h1>{props.title}</h1>
      </Show>
      <p>{props.children}</p>
      <p>
        {sitePasscode()
          ? "Enter the site's passcode in Settings → AI to unlock them on this device, or add your own OpenRouter key there."
          : "Add your own OpenRouter key in Settings → AI (with credit at openrouter.ai), or set PAID_PASSCODE on Netlify and enter it there."}
      </p>
    </div>
  )
}
