import { createSignal } from "solid-js"

// A view saved before Omni was removed ("omni") isn't in the list, so the app opens on Chat.
export type View = "chat" | "code" | "design" | "cowork" | "agents" | "image" | "video" | "audio"

/** In the order they're listed; `first` starts a new group: talking, working, making. */
export const VIEWS: { id: View; label: string; first?: boolean }[] = [
  { id: "chat", label: "Chat" },
  { id: "code", label: "Code", first: true },
  { id: "cowork", label: "Cowork" },
  { id: "agents", label: "Agents" },
  { id: "design", label: "Design", first: true },
  { id: "image", label: "Images" },
  { id: "video", label: "Video" },
  { id: "audio", label: "Audio" },
]

function initial(): View {
  try {
    const saved = localStorage.getItem("personal-ai:view")
    return VIEWS.some((v) => v.id === saved) ? (saved as View) : "chat"
  } catch {
    return "chat"
  }
}

const [view, setViewSignal] = createSignal<View>(initial())
export { view }

export function setView(next: View) {
  setViewSignal(next)
  try {
    localStorage.setItem("personal-ai:view", next)
  } catch {
    // Storage unavailable: the choice lasts for this session.
  }
}
