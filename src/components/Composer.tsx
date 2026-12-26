import { createEffect, createSignal, For, onCleanup, onMount, Show } from "solid-js"
import { Portal } from "solid-js/web"
import { ACCEPT, readFile } from "../lib/files"
import { isImage } from "../lib/history"
import { cw, restoreCowork } from "../lib/coworkspace"
import { paidModels } from "../lib/providers"
import { NOBODY } from "../lib/roster"
import type { Specialist } from "../lib/specialists"
import { activeConversation, activeId, chatPersona, disconnectRepo, isStreaming, send, setCoworkAccess, setSpecialist, settings, stop, updateSettings } from "../lib/store"
import { AI_TOOLS, findTool } from "../lib/tools"
import type { Attachment, RepoTarget, Settings } from "../lib/types"
import { GitHubDialog, WebPageDialog } from "./AddDialogs"
import { Enhance } from "./Enhance"
import { comparing, ModelPicker, toggleCompare } from "./ModelPicker"
import { SpecialistDialog } from "./Specialist"
import { IconBot, IconCamera, IconCheck, IconFile, IconFolder, IconGitHub, IconGlobe, IconImage, IconLink, IconPlus, IconSparkle, IconX } from "./icons"

const THINKING: { value: NonNullable<Settings["thinking"]>; label: string; hint: string }[] = [
  { value: "auto", label: "Auto", hint: "Quick for easy messages, deeper for hard ones" },
  { value: "quick", label: "Quick", hint: "Fast answers, little thinking" },
  { value: "deep", label: "Deep", hint: "Thinks longer and checks its answer" },
]

export function Composer(props: { autofocus?: boolean; draft?: () => string | undefined; onDraftUsed?: () => void }) {
  const [text, setText] = createSignal("")
  const [files, setFiles] = createSignal<Attachment[]>([])
  const [error, setError] = createSignal<string>()
  const [dragging, setDragging] = createSignal(false)
  const [menu, setMenu] = createSignal(false)
  const [menuRoom, setMenuRoom] = createSignal(520)
  const [tool, setTool] = createSignal<string>()
  const [dialog, setDialog] = createSignal<"github" | "web">()
  // A repo picked for the next message; once sent it stays connected to the chat.
  const [pendingRepo, setPendingRepo] = createSignal<RepoTarget>()
  const connected = () => pendingRepo() ?? activeConversation()?.repo
  // The same for letting it open Cowork files.
  const [pendingCowork, setPendingCowork] = createSignal(false)
  const cowork = () => pendingCowork() || !!activeConversation()?.cowork
  const toggleCowork = () => {
    const id = activeId()
    if (id) setCoworkAccess(id, !cowork())
    setPendingCowork(id ? false : !pendingCowork())
  }
  // And for who answers: somebody chosen here, instead of whoever suits each question.
  const [pendingWho, setPendingWho] = createSignal<Specialist>()
  const [choosing, setChoosing] = createSignal(false)
  const who = () => pendingWho() ?? activeConversation()?.specialist
  const chooseWho = (choice: string | undefined, picked?: Specialist) => {
    const next = picked ?? (choice === NOBODY ? { slug: NOBODY, name: "Just the assistant", emoji: "💬" } : undefined)
    const id = activeId()
    if (id) setSpecialist(id, next)
    setPendingWho(id ? undefined : next)
  }
  const thinking = () => THINKING.find((t) => t.value === (settings.thinking ?? "auto"))!
  let input!: HTMLTextAreaElement
  let picker!: HTMLInputElement
  let camera!: HTMLInputElement
  let menuRoot!: HTMLDivElement

  const streaming = () => isStreaming(activeId())
  const canSend = () => (text().trim() !== "" || files().length > 0) && !streaming()

  const resize = () => {
    input.style.height = "auto"
    input.style.height = Math.min(input.scrollHeight, 280) + "px"
  }

  const closeMenu = (e: MouseEvent) => !menuRoot.contains(e.target as Node) && setMenu(false)
  const escape = (e: KeyboardEvent) => e.key === "Escape" && setMenu(false)
  onMount(() => {
    document.addEventListener("mousedown", closeMenu)
    document.addEventListener("keydown", escape)
    if (props.autofocus && matchMedia("(pointer: fine)").matches) input.focus()
  })
  onCleanup(() => {
    document.removeEventListener("mousedown", closeMenu)
    document.removeEventListener("keydown", escape)
  })

  const pick = (fn: () => void) => () => {
    setMenu(false)
    fn()
  }

  // Suggestions on the empty screen fill the box.
  createEffect(() => {
    const d = props.draft?.()
    if (d) {
      setText(d)
      queueMicrotask(() => {
        resize()
        input.focus()
      })
      props.onDraftUsed?.()
    }
  })

  async function add(list: FileList | File[]) {
    setError(undefined)
    for (const file of Array.from(list)) {
      try {
        const a = await readFile(file)
        setFiles((f) => [...f, a])
      } catch (e) {
        setError((e as Error).message)
      }
    }
  }

  function submit() {
    if (!canSend()) return input.focus()
    send(text().trim(), files(), tool(), pendingRepo(), pendingCowork(), pendingWho())
    setText("")
    setFiles([])
    setTool(undefined)
    setPendingRepo(undefined)
    setPendingCowork(false)
    setPendingWho(undefined)
    setError(undefined)
    queueMicrotask(resize)
  }

  return (
    <form
      class={`composer ask ${dragging() ? "dragging" : ""}`}
      onSubmit={(e) => {
        e.preventDefault()
        submit()
      }}
      onDragOver={(e) => {
        e.preventDefault()
        setDragging(true)
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault()
        setDragging(false)
        if (e.dataTransfer?.files.length) void add(e.dataTransfer.files)
      }}
    >
      <Show when={files().length}>
        <div class="attachments">
          <For each={files()}>
            {(f) => (
              <div class="attachment">
                <Show when={isImage(f)} fallback={<span class="file-chip"><IconFile />{f.name}</span>}>
                  <img src={`data:${f.mediaType};base64,${f.data}`} alt={f.name} />
                </Show>
                <button type="button" class="remove" aria-label={`Remove ${f.name}`} onClick={() => setFiles((list) => list.filter((x) => x.id !== f.id))}>
                  <IconX />
                </button>
              </div>
            )}
          </For>
        </div>
      </Show>
      <textarea
        ref={input}
        rows={1}
        placeholder={tool() ? `${findTool(tool())!.label}: type or paste here` : "Message Jonny's AI"}
        value={text()}
        onInput={(e) => {
          setText(e.currentTarget.value)
          resize()
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.isComposing && matchMedia("(pointer: fine)").matches) {
            e.preventDefault()
            submit()
          }
        }}
        onPaste={(e) => {
          const pasted = Array.from(e.clipboardData?.files ?? [])
          if (pasted.length) {
            e.preventDefault()
            void add(pasted)
          }
        }}
      />
      <Show when={error()}>
        <div class="composer-error">{error()}</div>
      </Show>
      <div class="composer-bar">
        <div class="tools-menu" ref={menuRoot}>
          <button
            type="button"
            class="chip add"
            title="Add photos, files, GitHub and AI tools"
            aria-label="Add photos, files and tools"
            aria-expanded={menu()}
            onClick={() => {
              // It opens above the whole box, in the room there is.
              setMenuRoom(Math.min(560, menuRoot.closest("form")!.getBoundingClientRect().top - 24))
              setMenu(!menu())
              // To say how many Cowork files there are.
              if (menu()) void restoreCowork()
            }}
          >
            <IconPlus />
          </button>
          <Show when={menu()}>
            <div class="menu" style={{ "max-height": `${menuRoom()}px` }} role="menu">
              <div class="menu-label">Add</div>
              <button type="button" role="menuitem" onClick={pick(() => picker.click())}>
                <IconImage /> Photos & files
              </button>
              <button type="button" role="menuitem" onClick={pick(() => camera.click())}>
                <IconCamera /> Take a photo
              </button>
              <button type="button" role="menuitem" onClick={pick(() => setDialog("github"))}>
                <IconGitHub /> GitHub repo
              </button>
              <button type="button" role="menuitem" onClick={pick(() => setDialog("web"))}>
                <IconLink /> Web page
              </button>
              <div class="menu-label">Let the AI use</div>
              <button type="button" role="menuitemcheckbox" aria-checked={cowork()} class={cowork() ? "on" : ""} disabled={!cw.files.length && !cowork()} onClick={pick(toggleCowork)}>
                <IconFolder />
                <span>
                  Your Cowork files
                  <small>{cw.files.length ? `Opens the ones it needs from your ${cw.files.length}, in this chat` : "None yet: add some in Cowork first"}</small>
                </span>
                <Show when={cowork()}>
                  <IconCheck />
                </Show>
              </button>
              <Show when={paidModels(settings)}>
                <button type="button" role="menuitemcheckbox" aria-checked={!!settings.search} class={settings.search ? "on" : ""} onClick={pick(() => updateSettings({ search: !settings.search }))}>
                  <IconGlobe />
                  <span>
                    Web search
                    <small>For news and recent facts. Billed, usually 1 to 3 cents a question</small>
                  </span>
                  <Show when={settings.search}>
                    <IconCheck />
                  </Show>
                </button>
              </Show>
              <Show when={!activeConversation()?.persona && !chatPersona()}>
                <div class="menu-label">Who answers</div>
                <button type="button" role="menuitem" class={who() ? "on" : ""} onClick={pick(() => setChoosing(true))}>
                  <IconBot />
                  <span>
                    Specialist
                    <small>{who()?.name ?? (settings.specialists === false ? "Off in Settings: choose one for this chat" : "The best of the agents, picked for each question")}</small>
                  </span>
                </button>
              </Show>
              <div class="menu-label">AI tools</div>
              {/* Thinking longer has its own control beside this menu. */}
              <For each={AI_TOOLS.filter((t) => t.id !== "think")}>
                {(t) => (
                  <button
                    type="button"
                    role="menuitem"
                    class={tool() === t.id ? "on" : ""}
                    onClick={pick(() => {
                      setTool(tool() === t.id ? undefined : t.id)
                      input.focus()
                    })}
                  >
                    <IconSparkle />
                    <span>
                      {t.label}
                      <small>{t.hint}</small>
                    </span>
                  </button>
                )}
              </For>
            </div>
          </Show>
        </div>
        <ModelPicker />
        {/* Drawn as a button that says what it's set to, with the menu itself lying over it. */}
        <label class={`chip think ${(settings.thinking ?? "auto") === "auto" ? "" : "on"}`} title={`How hard it thinks: ${thinking().hint.toLowerCase()}`}>
          <span aria-hidden="true">
            <span class="long">Thinking: </span>
            {thinking().label}
          </span>
          <select aria-label="How hard it thinks" value={settings.thinking ?? "auto"} onChange={(e) => updateSettings({ thinking: e.currentTarget.value as Settings["thinking"] })}>
            <For each={THINKING}>
              {(t) => (
                <option value={t.value} title={t.hint} selected={t.value === (settings.thinking ?? "auto")}>
                  {t.label}
                </option>
              )}
            </For>
          </select>
        </label>
        <button type="button" class={`chip compare ${comparing() ? "on" : ""}`} aria-pressed={comparing()} title="Send each message to two models at once" onClick={toggleCompare}>
          Compare
        </button>
        <input ref={picker} type="file" multiple accept={ACCEPT} hidden onChange={(e) => e.currentTarget.files && void add(e.currentTarget.files).then(() => (picker.value = ""))} />
        <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={(e) => e.currentTarget.files && void add(e.currentTarget.files).then(() => (camera.value = ""))} />
        <Show when={connected()}>
          {(r) => (
            <button
              type="button"
              class="chip on extra"
              title="Disconnect this repo from the chat"
              onClick={() => (pendingRepo() ? setPendingRepo(undefined) : disconnectRepo(activeId()!))}
            >
              <IconGitHub />
              <span>{r().repo}</span>
              <IconX />
            </button>
          )}
        </Show>
        <Show when={who()}>
          {(w) => (
            <button type="button" class="chip on extra" title="Go back to picking somebody for each question" onClick={() => chooseWho(undefined)}>
              <span>
                {w().emoji ?? "🤖"} {w().name}
              </span>
              <IconX />
            </button>
          )}
        </Show>
        <Show when={cowork()}>
          <button type="button" class="chip on extra" title="Stop the AI opening your Cowork files in this chat" onClick={toggleCowork}>
            <IconFolder />
            <span>Cowork files</span>
            <IconX />
          </button>
        </Show>
        <Show when={tool()}>
          <button type="button" class="chip on extra" title="Remove tool" onClick={() => setTool(undefined)}>
            <IconSparkle />
            {findTool(tool())!.label}
            <IconX />
          </button>
        </Show>
        <span class="spacer" />
        {/* Only once there's enough to work with, so the bar stays clear. */}
        <Show when={text().trim().length > 12 && !streaming()}>
          <Enhance
            kind="chat"
            text={text()}
            onText={(t) => {
              setText(t)
              queueMicrotask(resize)
            }}
            onError={setError}
          />
        </Show>
        <Show
          when={streaming()}
          fallback={
            <button type="submit" class="send" aria-label="Send message">
              Send
            </button>
          }
        >
          <button type="button" class="send stop" aria-label="Stop generating" onClick={() => stop(activeId()!)}>
            Stop
          </button>
        </Show>
      </div>
      {/* Portaled out of this form: the dialogs have forms, and colours, of their own. */}
      <Show when={choosing()}>
        <Portal>
          <SpecialistDialog chosen={who()?.slug} onPick={chooseWho} onClose={() => setChoosing(false)} />
        </Portal>
      </Show>
      <Show when={dialog()}>
        <Portal>
          <Show when={dialog() === "github"} fallback={<WebPageDialog onClose={() => setDialog(undefined)} onAdd={(list) => setFiles((f) => [...f, ...list])} />}>
            <GitHubDialog
              onClose={() => setDialog(undefined)}
              onAdd={(list, repo) => {
                setFiles((f) => [...f, ...list])
                setPendingRepo(repo)
              }}
            />
          </Show>
        </Portal>
      </Show>
    </form>
  )
}
