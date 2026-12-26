import { createEffect, createSignal, For, on, onCleanup, onMount, Show } from "solid-js"
import { canvas, download, followLink, setCanvas, standalonePage, watchedDocument } from "../lib/canvas"
import { canPreview, canRun, fileExtension } from "../lib/markdown"
import { languageFor } from "../lib/proof"
import { activeConversation, isStreaming, send } from "../lib/store"
import { view } from "../lib/view"
import { RunPanel } from "./RunPanel"
import { IconCopy, IconDownload, IconExternal, IconSparkle, IconX } from "./icons"

/** Side panel that runs HTML/SVG from a reply in a sandboxed frame, or shows the code. */
export function Canvas() {
  const [tab, setTab] = createSignal<"preview" | "code">("preview")
  const [errors, setErrors] = createSignal<string[]>([])
  const doc = () => canvas()!
  const previewable = () => canPreview(doc().lang, doc().code)
  /** Code that's run rather than shown as a page. */
  const program = () => (doc().run && canRun(doc().lang) ? { language: languageFor(doc().lang)!, code: doc().code } : undefined)
  const filename = () => `${doc().title.split("/").pop()!.replace(/\.\w+$/, "").replace(/[^\w-]+/g, "-").toLowerCase() || "code"}.${fileExtension(doc().lang)}`
  let frame: HTMLIFrameElement | undefined

  const listen = (e: MessageEvent) => {
    // Only the previewed page itself, not anything else that can post a message here.
    if (!frame || e.source !== frame.contentWindow) return
    if (typeof e.data?.openPage === "string") {
      const href = e.data.openPage.slice(0, 300)
      return void followLink(doc(), href).then((found) => found || setErrors((list) => [...new Set([...list, `There's no page at ${href}`])].slice(0, 5)))
    }
    if (typeof e.data?.previewError !== "string") return
    const line = Number(e.data.line)
    const text = `${e.data.previewError.slice(0, 500)}${line > 0 ? ` (line ${line})` : ""}`
    setErrors((list) => (list.includes(text) || list.length >= 5 ? list : [...list, text]))
  }
  onMount(() => addEventListener("message", listen))
  onCleanup(() => removeEventListener("message", listen))
  createEffect(
    on(canvas, () => {
      setErrors([])
      setTab("preview")
    }),
  )

  const canFix = () => (view() === "chat" && !!activeConversation() && !isStreaming(activeConversation()!.id)) || view() === "code"
  async function fixProgram(told: string) {
    const { title, code, lang } = doc()
    if (view() === "code") {
      const { askAI } = await import("../lib/codeai")
      void askAI(`Running ${title} gives this:\n${told}\n\nFind the cause and fix it.`)
    } else send(`I ran this program, and it doesn't work:\n\n${told}\n\nFind the cause, fix it, and give the complete corrected program.\n\n\`\`\`${lang}\n${code}\n\`\`\``, [])
  }
  /** Sends the page's errors back to whichever AI is on screen. */
  async function fix() {
    const list = errors().map((e) => `- ${e}`).join("\n")
    const { title, code, lang } = doc()
    setErrors([])
    if (view() === "code") {
      const { askAI } = await import("../lib/codeai")
      void askAI(`The preview of ${title} shows these errors when it runs:\n${list}\n\nFind the cause and fix it.`)
    } else send(`This page shows errors when it runs:\n${list}\n\nFind the cause, fix it, and give the complete corrected page.\n\n\`\`\`${lang || "html"}\n${code}\n\`\`\``, [])
  }

  return (
    <Show when={canvas()}>
      <aside class="canvas" aria-label="Canvas">
        <div class="canvas-head">
          <div class="segmented">
            <Show when={previewable()}>
              <button class={tab() === "preview" ? "on" : ""} onClick={() => setTab("preview")}>
                Preview
              </button>
            </Show>
            <Show when={program()}>
              <button class={tab() === "preview" ? "on" : ""} onClick={() => setTab("preview")}>
                Run
              </button>
            </Show>
            <button class={tab() === "code" || !(previewable() || program()) ? "on" : ""} onClick={() => setTab("code")}>
              Code
            </button>
          </div>
          <span class="spacer" />
          <Show when={previewable()}>
            <button
              class="icon-button"
              title="Open in new tab"
              aria-label="Open in new tab"
              onClick={() => {
                const url = URL.createObjectURL(new Blob([standalonePage(doc())], { type: "text/html" }))
                window.open(url, "_blank", "noopener")
                setTimeout(() => URL.revokeObjectURL(url), 60_000)
              }}
            >
              <IconExternal />
            </button>
          </Show>
          <button class="icon-button" title="Copy" aria-label="Copy code" onClick={() => navigator.clipboard.writeText(doc().code)}>
            <IconCopy />
          </button>
          <button class="icon-button" title="Download" aria-label="Download" onClick={() => download(filename(), doc().code)}>
            <IconDownload />
          </button>
          <button class="icon-button" aria-label="Close canvas" onClick={() => setCanvas(undefined)}>
            <IconX />
          </button>
        </div>
        <Show when={errors().length}>
          <div class="notice error preview-errors" role="alert">
            <div>
              <strong>This page has {errors().length === 1 ? "an error" : "errors"}</strong>
              <For each={errors()}>{(e) => <div class="small-text">{e}</div>}</For>
            </div>
            <Show when={canFix()}>
              <button class="button ghost small-button" onClick={() => void fix()}>
                <IconSparkle /> Fix with AI
              </button>
            </Show>
          </div>
        </Show>
        <Show when={program() && tab() === "preview"}>
          <RunPanel program={program()!} onFix={canFix() ? (told) => void fixProgram(told) : undefined} />
        </Show>
        <Show when={!(program() && tab() === "preview")}>
        <Show
          when={previewable() && tab() === "preview"}
          fallback={
            <pre class="canvas-code">
              <code>{doc().code}</code>
            </pre>
          }
        >
          {/* No allow-same-origin: the page can run scripts but can't touch this app or its storage. */}
          <iframe ref={frame} class="canvas-frame" title="Preview" sandbox="allow-scripts allow-forms allow-modals allow-popups" srcdoc={watchedDocument(doc())} />
        </Show>
        </Show>
      </aside>
    </Show>
  )
}
