import { createSignal, type JSX, Show } from "solid-js"
import { canChat, refreshStatus } from "../lib/catalog"
import { ownKeyRefused, ownKeyState, siteEmail, siteOpenRouter, sitePasscode, siteSearch } from "../lib/route"
import { paidModels, unlockPaid } from "../lib/providers"
import { isIOS } from "../lib/install"
import { clearAll, settings, updateSettings } from "../lib/store"
import type { Settings } from "../lib/types"
import { IconX } from "./icons"
import { MemoryNotes } from "./Memory"

export function Modal(props: { title: string; onClose: () => void; children: JSX.Element; wide?: boolean }) {
  return (
    <div class="modal-scrim" onClick={(e) => e.target === e.currentTarget && props.onClose()} onKeyDown={(e) => e.key === "Escape" && props.onClose()}>
      <div class={`modal ${props.wide ? "wide" : ""}`} role="dialog" aria-modal="true" aria-label={props.title}>
        <div class="modal-head">
          <h2>{props.title}</h2>
          <button class="icon-button" aria-label="Close" onClick={props.onClose}>
            <IconX />
          </button>
        </div>
        {props.children}
      </div>
    </div>
  )
}

export function Segmented<T extends string>(props: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div class="segmented" role="radiogroup">
      {props.options.map((o) => (
        <button role="radio" aria-checked={props.value === o.value} class={props.value === o.value ? "on" : ""} onClick={() => props.onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

function KeyField(props: { label: string; hint: string; value: string; placeholder: string; onSave: (v: string) => void; children?: JSX.Element }) {
  return (
    <label class="field">
      <span>{props.label}</span>
      <small>{props.hint}</small>
      <input
        class="text-input"
        type="password"
        autocomplete="off"
        spellcheck={false}
        placeholder={props.placeholder}
        value={props.value}
        onChange={(e) => props.onSave(e.currentTarget.value.trim())}
      />
      {props.children}
    </label>
  )
}

/** Says how OpenRouter took the key saved on this device, so a bad one is noticed here and not in a chat. */
function OwnKeyStatus(props: { onClear: () => void }) {
  const key = () => settings.openrouterKey.trim()
  return (
    <Show when={key()}>
      <span class="key-state small-text" role="status">
        <Show when={key().startsWith("sk-or-")} fallback={<span class="error-text">That isn't an OpenRouter key: they start with “sk-or-”.</span>}>
          <Show when={ownKeyState() === "checking"}>Checking the key…</Show>
          <Show when={ownKeyState() === "works"}>
            <span class="ok-text">OpenRouter accepts this key.</span>
          </Show>
          <Show when={ownKeyState() === "refused"}>
            <span class="error-text">
              OpenRouter refuses this key: it may have been deleted or mistyped.
              {siteOpenRouter() ? " The site's own key is being used instead, for free models." : " Paste a working one."}
            </span>
          </Show>
        </Show>
        <button
          type="button"
          class="link-button"
          onClick={(e) => {
            // Inside the field's label, a click would otherwise go on to the text box.
            e.preventDefault()
            props.onClear()
          }}
        >
          Clear
        </button>
      </span>
    </Show>
  )
}

function OnOff(props: { label: string; hint: JSX.Element; value: boolean; onChange: (on: boolean) => void; children?: JSX.Element }) {
  return (
    <div class="field">
      <span>{props.label}</span>
      <small>{props.hint}</small>
      <Segmented<"on" | "off">
        value={props.value ? "on" : "off"}
        options={[
          { value: "on", label: "On" },
          { value: "off", label: "Off" },
        ]}
        onChange={(v) => props.onChange(v === "on")}
      />
      {props.children}
    </div>
  )
}

/** The owner's passcode: unlocks paid models on the site's own key, on this device. */
function PaidUnlock() {
  const [code, setCode] = createSignal("")
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal<string>()
  async function unlock() {
    setBusy(true)
    setError(undefined)
    try {
      updateSettings({ sitePass: await unlockPaid(code().trim()) })
      setCode("")
      await refreshStatus(settings)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div class="field">
      <span>Owner's passcode</span>
      <Show
        when={settings.sitePass}
        fallback={
          <>
            <small>Enter the site's passcode once on this device to use every model (GPT, Claude, Gemini…), billed to the site's OpenRouter account, and to send email from the app if that's set up.</small>
            <form
              class="inline"
              onSubmit={(e) => {
                e.preventDefault()
                if (code().trim()) void unlock()
              }}
            >
              <input
                class="text-input"
                type="password"
                inputmode="numeric"
                autocomplete="off"
                placeholder="Passcode"
                aria-label="Passcode"
                value={code()}
                onInput={(e) => setCode(e.currentTarget.value)}
              />
              <button class="button" type="submit" disabled={busy() || !code().trim()}>
                {busy() ? "Checking…" : "Unlock"}
              </button>
            </form>
            <Show when={error()}>{(e) => <p class="small-text error-text">{e()}</p>}</Show>
          </>
        }
      >
        <small>Unlocked on this device: every model is in the model picker{siteEmail().ready ? ", and emails you approve can be sent from here" : ""}.</small>
        <div class="inline">
          <button
            class="button ghost"
            onClick={() => {
              updateSettings({ sitePass: undefined })
              void refreshStatus(settings)
            }}
          >
            Lock this device
          </button>
        </div>
      </Show>
    </div>
  )
}

export function SettingsDialog(props: { onClose: () => void }) {
  const save = (patch: Parameters<typeof updateSettings>[0]) => {
    updateSettings(patch)
    void refreshStatus(settings)
  }
  return (
    <Modal title="Settings" onClose={props.onClose}>
      <h3 class="section">AI</h3>
      <p class="muted small-text">
        The AI runs on OpenRouter, using this site's own key, so free models (Gemma, Nemotron, GLM and more) work with no setup. Every other model
        (GPT, Claude, Gemini, Grok and hundreds more), and making pictures and videos, is paid: unlock them with the site's passcode, or add your own OpenRouter key.
      </p>
      <p class="small-text key-status">
        Status: <strong>{canChat() ? "ready" : "the site has no OpenRouter key yet: add one below"}</strong>
      </p>
      <Show when={sitePasscode() && (!settings.openrouterKey.trim() || ownKeyRefused())}>
        <PaidUnlock />
      </Show>
      <KeyField
        label="Your own OpenRouter key (optional)"
        hint="Only needed to bill paid models to a different account: openrouter.ai → Settings → API Keys → Create, with credit at openrouter.ai → Credits. Saved only on this device."
        placeholder="sk-or-…"
        value={settings.openrouterKey}
        onSave={(openrouterKey) => save({ openrouterKey })}
      >
        <OwnKeyStatus onClear={() => save({ openrouterKey: "" })} />
      </KeyField>
      <KeyField
        label="GitHub token"
        hint="Needed to push changes, and for private repos. github.com → Settings → Developer settings → Fine-grained tokens → choose your repos → Permissions: Contents and Pull requests set to Read and write. Saved only on this device."
        placeholder="github_pat_…"
        value={settings.githubToken}
        onSave={(githubToken) => updateSettings({ githubToken })}
      />
      <OnOff
        label="Keep working when the app is closed"
        hint="Replies are written on this site's server, so they finish even if you close the app or lock your phone, and are waiting when you come back. Your keys are only used for the request and never stored."
        value={settings.background !== false}
        onChange={(background) => updateSettings({ background })}
      />
      <h3 class="section">Assistant</h3>
      <label class="field">
        <span>Custom instructions</span>
        <small>Things to do, or not do, in every new chat.</small>
        <textarea
          rows={4}
          placeholder="e.g. I'm a product designer in London. Keep answers short and use British spelling."
          value={settings.system}
          onChange={(e) => updateSettings({ system: e.currentTarget.value })}
        />
      </label>
      <OnOff
        label="Specialists"
        hint="Brings in the best-suited of the agents for each thing you ask, in Chat, Code, Design, Cowork and the Improve buttons. Their name shows beside the work. Costs no extra AI requests."
        value={settings.specialists !== false}
        onChange={(specialists) => updateSettings({ specialists })}
      />
      <OnOff
        label="Use tools"
        hint="In Chat, the AI can search the web and open pages, run and test code, build projects of several files, draft emails for you to approve, do exact sums, check rates and the weather, read the connected repo, and save files to Cowork. You see each step it takes."
        value={settings.lookups !== false}
        onChange={(lookups) => updateSettings({ lookups })}
      >
        <Show when={settings.lookups !== false}>
          <ul class="tool-status small-text">
            <li>
              <strong>Web search:</strong>{" "}
              {siteSearch() ? "the whole web." : "free sources only (Wikipedia, Stack Overflow and Hacker News). For the whole web, add SEARCH_API_KEY on Netlify."}
            </li>
            <li>
              <strong>Code:</strong> runs on this device, sealed off from the app and the internet. Python is a 6 MB download, the first time.
            </li>
            <li>
              <strong>Email:</strong> nothing is ever sent without your tap.{" "}
              {siteEmail().ready ? `Emails you approve go from ${siteEmail().from}.` : siteEmail().needs ? `Drafts open in Gmail or your mail app. To send from here, add ${siteEmail().needs} on Netlify.` : "Drafts open in Gmail or your mail app."}
            </li>
          </ul>
        </Show>
      </OnOff>
      <Show when={paidModels(settings)}>
        <OnOff
          label="Web search"
          hint="For news and recent facts, through OpenRouter. Billed to your OpenRouter account, usually 1 to 3 cents a question."
          value={!!settings.search}
          onChange={(search) => updateSettings({ search })}
        />
      </Show>
      <OnOff
        label="Memory"
        hint="The AI keeps short notes about you and uses them in later chats and agents' tasks, and can look through your other chats. Kept on this device, and sent to the AI with your messages."
        value={settings.memory !== false}
        onChange={(memory) => updateSettings({ memory })}
      >
        <Show when={settings.memory !== false}>
          <MemoryNotes />
        </Show>
      </OnOff>
      <h3 class="section">App</h3>
      <div class="field">
        <span>Theme</span>
        <Segmented<Settings["theme"]>
          value={settings.theme}
          options={[
            { value: "system", label: "System" },
            { value: "light", label: "Light" },
            { value: "dark", label: "Dark" },
          ]}
          onChange={(theme) => updateSettings({ theme })}
        />
      </div>
      <div class="field row">
        <button
          class="button ghost danger"
          onClick={() => confirm("Delete every chat on this device? This can't be undone.") && void clearAll()}
        >
          Delete all chats
        </button>
      </div>
      <p class="muted small-text">Chats and keys are stored on this device only.</p>
    </Modal>
  )
}

export function InstallHelp(props: { onClose: () => void }) {
  return (
    <Modal title="Install Jonny's AI project" onClose={props.onClose}>
      <Show
        when={isIOS()}
        fallback={
          <ol class="steps">
            <li>
              <strong>Chrome or Edge (desktop):</strong> click the install icon at the right of the address bar, or open the browser menu and choose <em>Install Jonny's AI project</em>.
            </li>
            <li>
              <strong>Android:</strong> open the browser menu (⋮) and tap <em>Install app</em> or <em>Add to Home screen</em>.
            </li>
            <li>
              <strong>Safari (Mac):</strong> choose <em>File → Add to Dock</em>.
            </li>
          </ol>
        }
      >
        <ol class="steps">
          <li>Open this site in Safari.</li>
          <li>
            Tap the <strong>Share</strong> button.
          </li>
          <li>
            Choose <strong>Add to Home Screen</strong>, then <strong>Add</strong>.
          </li>
        </ol>
      </Show>
      <p class="muted small-text">The installed app opens in its own window and still loads your past chats when you're offline.</p>
    </Modal>
  )
}
