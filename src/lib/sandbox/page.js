// Goes first in a page being tried out in the sandbox (run.ts): passes on what it logs and what
// goes wrong, stands in for what a sealed page lacks, then runs the check and says what's there.
// Sent as text, with the check written into it, so it's plain JavaScript.
;(() => {
  const send = (m) => parent.postMessage(m, "*")
  let sent = 0
  const say = (text, error) => {
    if (sent++ < 300) send({ type: "output", parts: [{ text: `${String(text).slice(0, 2000)}\n`, error }] })
  }
  const show = (v) => {
    if (v instanceof Error) return trace(v)
    if (v instanceof Element) return v.outerHTML.slice(0, 300)
    if (typeof v !== "object" || v === null) return String(v)
    try {
      return JSON.stringify(v)
    } catch {
      return String(v)
    }
  }
  const trace = (e) => {
    const at = String(e?.stack ?? "").split("\n").filter((l) => /^\s*at |@/.test(l) && !/data:|blob:|__going|about:srcdoc/.test(l)).slice(0, 4).join("\n")
    return e instanceof Error || e?.message ? `${e.name ?? "Error"}: ${e.message}${at ? `\n${at}` : ""}` : String(e)
  }
  let errors = 0
  const wrong = (text) => {
    errors++
    say(text, true)
  }
  for (const [k, error] of [["log"], ["info"], ["debug"], ["warn", true], ["error", true]]) console[k] = (...a) => say(a.map(show).join(" "), error)

  // What the sandbox itself won't allow isn't the page's fault.
  const blocked = new Set()
  addEventListener("securitypolicyviolation", (e) => {
    const what = e.blockedURI.replace(/^data.*/, "data").slice(0, 100)
    if (!/^https?:/.test(what) || blocked.has(what)) return
    blocked.add(what)
    say(`(Not tried here, as there's no internet in the sandbox: ${what})`)
  })
  addEventListener(
    "error",
    (e) => {
      if (e.error || e.message) return wrong(e.error ? trace(e.error) : `${e.message}${e.lineno ? ` (line ${e.lineno})` : ""}`)
      const url = e.target?.src || e.target?.href
      if (!url || typeof url !== "string") return
      setTimeout(() => ![...blocked].some((b) => url.startsWith(b)) && wrong(`Couldn't load ${url.startsWith("data:") ? `a <${e.target.tagName.toLowerCase()}>` : url.replace(/^.*\/(?=[^/]*$)/, "")}`), 50)
    },
    true,
  )
  addEventListener("unhandledrejection", (e) => {
    const text = trace(e.reason)
    if (/Failed to fetch|Load failed|NetworkError/.test(text)) return say("(A request to the internet was refused: there's none in the sandbox)")
    wrong(text)
  })

  const memory = () => {
    const kept = new Map()
    return new Proxy(
      { getItem: (k) => kept.get(String(k)) ?? null, setItem: (k, v) => void kept.set(String(k), String(v)), removeItem: (k) => void kept.delete(String(k)), clear: () => kept.clear(), key: (i) => [...kept.keys()][i] ?? null },
      { get: (t, k) => (k in t ? t[k] : k === "length" ? kept.size : kept.get(String(k))), set: (_, k, v) => (kept.set(String(k), String(v)), true), deleteProperty: (_, k) => (kept.delete(String(k)), true) },
    )
  }
  for (const name of ["localStorage", "sessionStorage"]) Object.defineProperty(window, name, { value: memory(), configurable: true })
  window.alert = (m) => say(`(The page says: ${m})`)
  window.confirm = (m) => (say(`(The page asks: ${m} It's told yes.)`), true)
  window.prompt = (m, d = "") => (say(`(The page asks: ${m} It's given “${d}”.)`), d)
  for (const name of ["RTCPeerConnection", "webkitRTCPeerConnection", "WebTransport"]) Object.defineProperty(window, name, { value: undefined })

  // Loops call this as they go round (prepare.ts). The clock starts again whenever the page gets
  // a rest, so only one that holds everything up is stopped.
  let since = performance.now()
  let n = 0
  setInterval(() => (since = performance.now()), 50)
  window.__going = () => {
    if (++n % 256 || performance.now() - since < 4000) return
    since = performance.now()
    throw new Error("A loop went on for more than 4 seconds, so it was stopped")
  }

  const finish = async () => {
    const pause = (ms) => new Promise((r) => setTimeout(r, ms))
    await pause(500)
    let value
    const test = __TEST__
    if (test) {
      try {
        value = await (0, eval)(`(async () => {${test}\n})()\n//# sourceURL=test.js`)
        if (value !== undefined) say(`The check gave: ${show(value)}`)
      } catch (e) {
        wrong(`The check failed: ${trace(e)}`)
      }
      await pause(150)
    }
    const text = (document.body?.innerText ?? "").replace(/\s*\n\s*/g, "\n").trim()
    send({ type: "page", ok: errors === 0, title: document.title.slice(0, 200), text: text.slice(0, 1500), more: text.length > 1500, wide: document.documentElement.scrollWidth > innerWidth + 2, width: innerWidth })
  }
  if (document.readyState === "complete") finish()
  else addEventListener("load", finish)
})()
