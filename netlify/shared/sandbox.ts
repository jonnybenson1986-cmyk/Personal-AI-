// The frame that code the AI wrote runs in (src/lib/sandbox). It's a document of its own, sent
// with its own policy, so it shares nothing with the app: no origin, storage, keys or pages, and
// no network. Scripts and styles may come from the public libraries listed; nothing else may be
// fetched, sent or opened. Python's files are handed in by the app, which checks each one.

export const SANDBOX_POLICY = [
  "default-src 'none'",
  "script-src 'unsafe-inline' 'unsafe-eval' data: blob: https://esm.sh https://cdn.jsdelivr.net https://unpkg.com https://cdnjs.cloudflare.com https://cdn.tailwindcss.com",
  "worker-src data: blob:",
  "style-src 'unsafe-inline' data: https://esm.sh https://cdn.jsdelivr.net https://unpkg.com https://cdnjs.cloudflare.com https://fonts.googleapis.com",
  "font-src data: https://fonts.gstatic.com https://cdn.jsdelivr.net https://cdnjs.cloudflare.com",
  "img-src data: blob:",
  "media-src data: blob:",
  "connect-src data: blob:",
  "frame-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
].join("; ")

/** The frame, with its policy inside it too, for when it can't come from the site (offline, or in development). */
export const SANDBOX_FRAME = `<!doctype html>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${SANDBOX_POLICY}">
<meta name="referrer" content="no-referrer">
<meta http-equiv="x-dns-prefetch-control" content="off">
<title>Sandbox</title>
<style>html,body,iframe{margin:0;width:100%;height:100%;border:0;display:block;overflow:hidden}</style>
<body>
<script>
  // The app's first message brings the worker's code, or a page to open, and a private line back.
  addEventListener("message", (e) => {
    const [line] = e.ports
    if (e.source !== parent || !line) return
    if (e.data.worker) {
      const code = e.data.worker
      const data = () => "data:text/javascript;charset=utf-8," + encodeURIComponent(code)
      const blob = () => URL.createObjectURL(new Blob([code], { type: "text/javascript" }))
      // Browsers differ in which of these they allow in a frame with no origin.
      const ways = [() => new Worker(data(), { type: "module" }), () => new Worker(blob(), { type: "module" }), () => new Worker(blob())]
      const start = (way) => {
        const next = (why) => (way + 1 < ways.length ? start(way + 1) : line.postMessage({ type: "broke", message: "This browser can't run code in a sandbox" + (why ? " (" + why + ")" : "") }))
        let up = false
        let worker
        try {
          worker = ways[way]()
        } catch (x) {
          return next(x.message)
        }
        worker.onerror = (x) => {
          if (up) return line.postMessage({ type: "broke", message: x.message || "The sandbox stopped" })
          worker.terminate()
          next(x.message)
        }
        worker.onmessage = (x) => {
          up = true
          line.postMessage(x.data)
        }
        line.onmessage = (x) => worker.postMessage(x.data)
      }
      start(0)
    } else {
      const page = document.createElement("iframe")
      page.setAttribute("sandbox", "allow-scripts")
      page.srcdoc = e.data.page
      addEventListener("message", (x) => {
        if (x.source === page.contentWindow) line.postMessage(x.data)
      })
      // It only opens once: a second time means it tried to go somewhere else.
      let opened = false
      page.onload = () => (opened ? line.postMessage({ type: "left" }) : (opened = true))
      document.body.append(page)
    }
  })
  parent.postMessage("sandbox ready", "*")
</script>
`

export function sandboxResponse() {
  return new Response(SANDBOX_FRAME, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      // "sandbox" here too, so it has no origin even when it's opened by itself.
      "content-security-policy": `sandbox allow-scripts; frame-ancestors 'self'; ${SANDBOX_POLICY}`,
      "x-frame-options": "SAMEORIGIN",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
      "cache-control": "no-cache",
    },
  })
}
