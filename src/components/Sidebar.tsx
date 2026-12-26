import { createMemo, createSignal, For, type JSX, Show } from "solid-js"
import { canInstall, install, standalone } from "../lib/install"
import { setView, type View, VIEWS, view } from "../lib/view"
import { activeId, conversations, deleteConversation, isStreaming, newChat, renameConversation, setActiveId } from "../lib/store"
import { unseenReports } from "../lib/agency"
import { IconChat, IconCode, IconEdit, IconFolder, IconImage, IconPalette, IconPeople, IconPlus, IconSearch, IconTrash, IconVideo, IconWave } from "./icons"

const NAV_ICON: Record<View, () => JSX.Element> = {
  chat: IconChat,
  code: IconCode,
  design: IconPalette,
  cowork: IconFolder,
  agents: IconPeople,
  image: IconImage,
  video: IconVideo,
  audio: IconWave,
}

export function Sidebar(props: { open: boolean; onClose: () => void; onSettings: () => void; onInstallHelp: () => void }) {
  const [query, setQuery] = createSignal("")
  const [renaming, setRenaming] = createSignal<string>()

  const [searching, setSearching] = createSignal(false)

  // The newest first, as they're kept.
  const found = createMemo(() => {
    const q = query().trim().toLowerCase()
    return conversations.filter((c) => !q || c.title.toLowerCase().includes(q) || c.turns.some((t) => t.text.toLowerCase().includes(q)))
  })
  const toggleSearch = () => {
    setQuery("")
    setSearching(!searching())
  }
  const when = (time: number) => new Date(time).toLocaleDateString([], { day: "numeric", month: "long", year: "numeric" })

  const open = (id: string) => {
    setActiveId(id)
    setView("chat")
    props.onClose()
  }

  return (
    <>
      <div class={`scrim ${props.open ? "show" : ""}`} onClick={props.onClose} />
      <aside class={`sidebar ${props.open ? "open" : ""}`}>
        <div class="brand">
          <img src="/favicon.svg" alt="" width="27" height="27" />
          Jonny's AI
        </div>
        <nav class="nav-switch" aria-label="Screens">
          <For each={VIEWS}>
            {(v) => (
              <button
                class={`${view() === v.id ? "on" : ""} ${v.first ? "first" : ""}`}
                aria-current={view() === v.id ? "page" : undefined}
                onClick={() => {
                  setView(v.id)
                  props.onClose()
                }}
              >
                {NAV_ICON[v.id]()}
                {v.label}
                <Show when={v.id === "agents" && unseenReports()}>
                  <span class="nav-badge" aria-label={`${unseenReports()} new reports`}>
                    {unseenReports()}
                  </span>
                </Show>
              </button>
            )}
          </For>
        </nav>
        <div class="chats-head">
          <h2>Chats</h2>
          <button class="icon-button small" classList={{ on: searching() }} title="Search chats" aria-label="Search chats" aria-expanded={searching()} onClick={toggleSearch}>
            <IconSearch />
          </button>
          <button
            class="icon-button small"
            title="New chat"
            aria-label="New chat"
            onClick={() => {
              newChat()
              setView("chat")
              props.onClose()
            }}
          >
            <IconPlus />
          </button>
        </div>
        <Show when={searching()}>
          <input
            class="search"
            type="search"
            placeholder="Search your chats"
            aria-label="Words to look for"
            value={query()}
            onInput={(e) => setQuery(e.currentTarget.value)}
            onKeyDown={(e) => e.key === "Escape" && toggleSearch()}
            ref={(el) => setTimeout(() => el.focus())}
          />
        </Show>
        <nav class="history" aria-label="Chats">
          <Show when={conversations.length === 0}>
            <p class="muted empty-history">Your chats will appear here. They're stored only on this device.</p>
          </Show>
          <Show when={conversations.length > 0 && !found().length}>
            <p class="muted empty-history">No chats mention “{query().trim()}”.</p>
          </Show>
          <For each={found()}>
            {(c) => (
                    <div class={`history-item ${activeId() === c.id ? "active" : ""}`}>
                      <Show
                        when={renaming() === c.id}
                        fallback={
                          <button class="history-title" onClick={() => open(c.id)} title={`${c.title} (${when(c.updatedAt)})`}>
                            <Show when={isStreaming(c.id)}>
                              <span class="live" />
                            </Show>
                            {c.title}
                          </button>
                        }
                      >
                        <input
                          class="rename"
                          value={c.title}
                          ref={(el) => setTimeout(() => el.select())}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") e.currentTarget.blur()
                            if (e.key === "Escape") setRenaming(undefined)
                          }}
                          onBlur={(e) => {
                            if (renaming() === c.id) renameConversation(c.id, e.currentTarget.value)
                            setRenaming(undefined)
                          }}
                        />
                      </Show>
                      <div class="history-actions">
                        <button class="icon-button small" title="Rename" aria-label="Rename chat" onClick={() => setRenaming(c.id)}>
                          <IconEdit />
                        </button>
                        <button
                          class="icon-button small"
                          title="Delete"
                          aria-label="Delete chat"
                          onClick={() => confirm(`Delete "${c.title}"?`) && void deleteConversation(c.id)}
                        >
                          <IconTrash />
                        </button>
                      </div>
                    </div>
            )}
          </For>
        </nav>
        <div class="sidebar-bottom">
          <Show when={!standalone()}>
            <button class="side-button" onClick={() => {
              props.onClose()
              canInstall() ? void install() : props.onInstallHelp()
            }}>
              Install app
            </button>
          </Show>
          <button
            class="side-button"
            onClick={() => {
              props.onClose()
              props.onSettings()
            }}
          >
            Settings
          </button>
        </div>
      </aside>
    </>
  )
}
