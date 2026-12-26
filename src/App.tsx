import { createEffect, createSignal, For, lazy, Match, on, onMount, Show, Suspense, Switch } from "solid-js"
import { useRegisterSW } from "virtual:pwa-register/solid"
import { InstallHelp, SettingsDialog } from "./components/Dialogs"
import { IconMenu, IconPlus, IconX } from "./components/icons"
import { Canvas } from "./components/Canvas"
import { Composer } from "./components/Composer"
import { Sidebar } from "./components/Sidebar"
import { Thread } from "./components/Thread"
import { canChat, refreshCatalog, refreshStatus } from "./lib/catalog"
import { activeConversation, chatPersona, loadConversations, loaded, newChat, setChatPersona, settings } from "./lib/store"
import { ownKeyRefused, siteOpenRouter } from "./lib/route"
import { view } from "./lib/view"
import { restoreAgency } from "./lib/agency"

// The workspaces load only when opened, so chat stays fast.
const CodeView = lazy(() => import("./components/code/CodeView"))
const DesignView = lazy(() => import("./components/design/DesignView"))
const CoworkView = lazy(() => import("./components/cowork/CoworkView"))
const ImagesView = lazy(() => import("./components/media/ImagesView"))
const VideoStudio = lazy(() => import("./components/media/VideoStudio"))
const AudioEditor = lazy(() => import("./components/media/AudioEditor"))
const AgentsView = lazy(() => import("./components/agents/AgentsView"))

const SUGGESTIONS = ["Explain a tricky concept simply", "Build a single-page to-do app", "Write a polite but firm email", "Plan a 3-day trip"]

export function App() {
  const [sidebar, setSidebar] = createSignal(false)
  const [showSettings, setShowSettings] = createSignal(false)
  const [showInstall, setShowInstall] = createSignal(false)
  const [draft, setDraft] = createSignal<string>()
  const [hideKeyNote, setHideKeyNote] = createSignal(false)

  const {
    needRefresh: [needRefresh],
    updateServiceWorker,
  } = useRegisterSW()

  createEffect(() => {
    const root = document.documentElement
    if (settings.theme === "system") root.removeAttribute("data-theme")
    else root.dataset.theme = settings.theme
    // The bar a phone draws around the app goes with the page.
    const page = getComputedStyle(root).getPropertyValue("--bg").trim()
    document.querySelectorAll('meta[name="theme-color"]').forEach((m) => settings.theme !== "system" && m.setAttribute("content", page))
  })

  // Without the key saved here, only what the site's own key covers can be offered.
  createEffect(on(ownKeyRefused, () => void refreshCatalog(settings), { defer: true }))

  onMount(() => {
    void loadConversations()
    // Code and Cowork replies that finished on the server while the app was closed come back now,
    // not only when those screens are opened.
    void import("./lib/coworkspace").then((m) => m.restoreCowork()).catch(() => {})
    // Pictures and videos that finished on OpenRouter are downloaded and kept.
    void import("./lib/gallery").then((m) => m.restoreGallery()).catch(() => {})
    // Agents' tasks that finished (or are still running) on the server report back.
    void restoreAgency()
    void Promise.all([import("./lib/workspace"), import("./lib/codeai")])
      .then(([w, ai]) => w.restoreWorkspace().then(ai.resumeCodeAI))
      .catch(() => {})
    void refreshStatus(settings)
  })

  const noKeys = () => canChat() === false

  return (
    <>
    <Show when={needRefresh()}>
      <div class="toast">
        A new version is ready.
        <button class="button primary" onClick={() => void updateServiceWorker(true)}>
          Reload
        </button>
      </div>
    </Show>
    <Show when={ownKeyRefused() && siteOpenRouter() && !hideKeyNote() && !showSettings() && !needRefresh()}>
      <div class="toast at-top" role="status">
        <span>The OpenRouter key saved on this device doesn't work any more, so free models are using the site's key.</span>
        <button class="button primary" onClick={() => setShowSettings(true)}>
          Settings
        </button>
        <button class="icon-button small" aria-label="Dismiss" onClick={() => setHideKeyNote(true)}>
          <IconX />
        </button>
      </div>
    </Show>
        <div class="app">
          <Sidebar open={sidebar()} onClose={() => setSidebar(false)} onSettings={() => setShowSettings(true)} onInstallHelp={() => setShowInstall(true)} />
          <Show when={view() !== "chat"}>
            <main class="main">
              <Suspense fallback={<div class="loading-bar" />}>
                <Switch>
                  <Match when={view() === "code"}>
                    <CodeView onMenu={() => setSidebar(true)} />
                  </Match>
                  <Match when={view() === "design"}>
                    <DesignView onMenu={() => setSidebar(true)} />
                  </Match>
                  <Match when={view() === "cowork"}>
                    <CoworkView onMenu={() => setSidebar(true)} />
                  </Match>
                  <Match when={view() === "image"}>
                    <ImagesView onMenu={() => setSidebar(true)} />
                  </Match>
                  <Match when={view() === "video"}>
                    <VideoStudio onMenu={() => setSidebar(true)} />
                  </Match>
                  <Match when={view() === "audio"}>
                    <AudioEditor onMenu={() => setSidebar(true)} />
                  </Match>
                  <Match when={view() === "agents"}>
                    <AgentsView onMenu={() => setSidebar(true)} />
                  </Match>
                </Switch>
              </Suspense>
            </main>
          </Show>
          <main class="main" style={{ display: view() === "chat" ? undefined : "none" }}>
            {/* On a computer the sidebar has all of this. */}
            <header class="topbar chat-top">
              <button class="icon-button" aria-label="Open sidebar" onClick={() => setSidebar(true)}>
                <IconMenu />
              </button>
              <strong class="chat-name">{activeConversation()?.title ?? "Jonny's AI"}</strong>
              <Show when={activeConversation()}>
                <button class="icon-button" title="New chat" aria-label="New chat" onClick={newChat}>
                  <IconPlus />
                </button>
              </Show>
            </header>
            <Show
              when={activeConversation()}
              fallback={
                <Show
                  when={!noKeys()}
                  fallback={
                    <div class="welcome">
                      <div class="setup">
                        <h1>One step to start</h1>
                        <p class="muted">Jonny's AI project runs on free open models through OpenRouter. Get a free key, no card needed:</p>
                        <ol class="steps setup-steps">
                          <li>
                            Sign up at{" "}
                            <a href="https://openrouter.ai/settings/keys" target="_blank" rel="noopener noreferrer">
                              openrouter.ai
                            </a>
                          </li>
                          <li>Create an API key and copy it</li>
                          <li>Paste it here in Settings</li>
                        </ol>
                        <button class="button primary wide" onClick={() => setShowSettings(true)}>
                          Add your free key
                        </button>
                      </div>
                    </div>
                  }
                >
                <div class="welcome">
                  <h1>{chatPersona() ? `Chat with ${chatPersona()!.name}` : "What's on your mind?"}</h1>
                  <Show when={chatPersona()}>
                    <p class="muted small-text">
                      The agent's brief from The Agency guides this chat.{" "}
                      <button class="link-button" onClick={() => setChatPersona(undefined)}>
                        Chat normally
                      </button>
                    </p>
                  </Show>
                  <ul class="suggestions">
                    <For each={SUGGESTIONS}>
                      {(s) => (
                        <li>
                          <button onClick={() => setDraft(s)}>{s}</button>
                        </li>
                      )}
                    </For>
                  </ul>
                  <Composer autofocus draft={draft} onDraftUsed={() => setDraft(undefined)} />
                </div>
                </Show>
              }
            >
              {(conv) => (
                <>
                  <Thread conv={conv()} />
                  <div class="composer-dock">
                    <Composer />
                    <p class="disclaimer">AI can make mistakes. Check important info.</p>
                  </div>
                </>
              )}
            </Show>
            <Show when={!loaded()}>
              <div class="loading-bar" />
            </Show>
          </main>
          <Canvas />
          <Show when={showSettings()}>
            <SettingsDialog
              onClose={() => setShowSettings(false)}
            />
          </Show>
          <Show when={showInstall()}>
            <InstallHelp onClose={() => setShowInstall(false)} />
          </Show>
        </div>
    </>
  )
}
