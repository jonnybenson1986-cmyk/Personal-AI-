import { createSignal, Show } from "solid-js"
import { paidModels } from "../../lib/providers"
import { settings } from "../../lib/store"
import { Segmented } from "../Dialogs"
import ImageEditor from "./ImageEditor"
import ImageStudio from "./ImageStudio"

type Mode = "create" | "edit"
const KEY = "personal-ai:images"

function saved(): Mode {
  // Making pictures needs paid models, so without them it opens on what works.
  const first = paidModels(settings) ? "create" : "edit"
  try {
    const last = localStorage.getItem(KEY)
    return last === "edit" || last === "create" ? last : first
  } catch {
    return first
  }
}

/** Making pictures and editing photos, side by side. */
export default function ImagesView(props: { onMenu: () => void }) {
  const [mode, setModeSignal] = createSignal<Mode>(saved())
  const [picture, setPicture] = createSignal<{ blob: Blob; name: string }>()
  const setMode = (m: Mode) => {
    setModeSignal(m)
    try {
      localStorage.setItem(KEY, m)
    } catch {
      // Storage unavailable: the choice lasts for this visit.
    }
  }
  const switcher = () => (
    <Segmented<Mode>
      value={mode()}
      options={[
        { value: "create", label: "Create" },
        { value: "edit", label: "Edit" },
      ]}
      onChange={setMode}
    />
  )
  return (
    <Show
      when={mode() === "edit"}
      fallback={
        <ImageStudio
          onMenu={props.onMenu}
          switcher={switcher()}
          onEdit={(blob, name) => {
            setPicture({ blob, name })
            setMode("edit")
          }}
        />
      }
    >
      <ImageEditor onMenu={props.onMenu} switcher={switcher()} picture={picture()} onPicture={() => setPicture(undefined)} />
    </Show>
  )
}
