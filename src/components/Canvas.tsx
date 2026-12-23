import { createEffect, createSignal, For, on, onCleanup, onMount, Show } from "solid-js"
import { canvas, download, setCanvas, standalonePage, watchedDocument } from "../lib/canvas"
import { canPreview, fileExtension } from "../lib/markdown"
import { activeConversation, isStreaming, send } from "../lib/store"
import { view } from "../lib/view"
import { IconCopy, IconDownload, IconExternal, IconSparkle, IconX } from "./icons"

/** Side panel that runs HTML/SVG from a reply in a sandboxed frame, or shows the code. */
export function Canvas() {
  const [tab, setTab] = createSignal<"preview" | "code">("preview")
  const [errors, setErrors] = createSignal<string[]>([])
  const doc = () => canvas()!
  const previewable = () => canPreview(doc().lang, doc().code)
  const filename = () => `${doc().title.split("/").pop()!.replace(/\.\w+$/, "").replace(/[^\w-]+/g, "-").toLowerCase() || "code"}.${fileExtension(doc().lang)}`
  let frame: HTMLIFrameElement | undefined

  const listen = (e: MessageEvent) => {
    // Only the previewed page itself, not anything else that can post a message here.
    if (!frame || e.source !== frame.contentWindow || typeof e.data?.previewError !== "string") return
    const line = Number(e.data.line)
    const text = `${e.data.previewError.slice(0, 500)}${line > 0 ? ` (line ${line})` : ""}`
    setErrors((list) => (list.includes(text) || list.length >= 5 ? list : [...list, text]))
  }
  onMount(() => addEventListener("message", listen))
  onCleanup(() => removeEventListener("message", listen))
  createEffect(on(canvas, () => setErrors([])))

  const canFix = () => (view() === "chat" && !!activeConversation() && !isStreaming(activeConversation()!.id)) || view() === "code"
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
            <button class={tab() === "code" || !previewable() ? "on" : ""} onClick={() => setTab("code")}>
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
      </aside>
    </Show>
  )
}
