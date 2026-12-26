import { createEffect, createSignal, on, onCleanup } from "solid-js"
import { download, setCanvas } from "../lib/canvas"
import { fileExtension, renderMarkdown } from "../lib/markdown"

/** What the Preview, Run, Download and Copy buttons on a code block do, wherever the reply is shown. */
async function codeAction(e: MouseEvent, title?: string) {
  const button = (e.target as HTMLElement).closest<HTMLButtonElement>(".code-action[data-action]")
  const block = button?.closest<HTMLElement>(".code")
  if (!button || !block) return
  const code = block.querySelector("code")?.textContent ?? ""
  const lang = block.dataset.lang ?? ""
  const path = block.dataset.path
  if (button.dataset.action === "preview") setCanvas({ title: path || title || "Preview", lang, code })
  if (button.dataset.action === "run") setCanvas({ title: path || title || "Program", lang, code, run: true })
  if (button.dataset.action === "download") download(path?.split("/").pop() || `code.${fileExtension(lang)}`, code)
  if (button.dataset.action === "copy") {
    const ok = await navigator.clipboard.writeText(code).then(() => true, () => false)
    button.textContent = ok ? "Copied" : "Couldn't copy"
    setTimeout(() => (button.textContent = "Copy"), 1500)
  }
}

/** A reply as Markdown, re-rendered at most once per frame while it streams in, with working code buttons. */
export function Markdown(props: { text: string; class?: string; title?: string }) {
  const [html, setHtml] = createSignal(renderMarkdown(props.text))
  let frame = 0
  createEffect(
    on(
      () => props.text,
      () => {
        if (frame) return
        frame = requestAnimationFrame(() => {
          frame = 0
          setHtml(renderMarkdown(props.text))
        })
      },
      { defer: true },
    ),
  )
  onCleanup(() => cancelAnimationFrame(frame))
  return <div class={`markdown ${props.class ?? ""}`} innerHTML={html()} onClick={(e) => void codeAction(e, props.title)} />
}
