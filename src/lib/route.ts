// What there is to work with: the site's set-up on Netlify (from /api/status), and whether the
// key saved on this device still works.
import { createSignal } from "solid-js"

/** Whether the site has its own OpenRouter key (OPENROUTER_API_KEY), so the AI works with none in the app. */
export const [siteOpenRouter, setSiteOpenRouter] = createSignal(false)
/** Whether the site has a passcode (PAID_PASSCODE) that unlocks paid models on its key. */
export const [sitePasscode, setSitePasscode] = createSignal(false)

/** Whether the site can search the whole web (SEARCH_API_KEY), and not only free public sources. */
export const [siteSearch, setSiteSearch] = createSignal(false)

/** Whether this device can send email through the site (EMAIL_API_KEY, and the owner's pass), who it's from, and what's still to be set. */
export const [siteEmail, setSiteEmail] = createSignal<{ ready: boolean; from?: string; needs?: string }>({ ready: false })

/** How OpenRouter takes the key saved on this device: checked when the app opens and when it's changed. */
export const [ownKeyState, setOwnKeyState] = createSignal<"unchecked" | "checking" | "works" | "refused">("unchecked")
/** The key saved here doesn't work, so the site's is used as if there were none (providers.ts). */
export const ownKeyRefused = () => ownKeyState() === "refused"
