import type { Config } from "@netlify/edge-functions"
import { paidUnlocked, passcodeSet } from "../shared/passcode.ts"
import { json, siteKey } from "../shared/proxy.ts"
import { searchKey } from "../shared/search.ts"

// Tells the app whether the site has its own OpenRouter key, whether a passcode for paid
// models is set, and whether this device's pass is still good. Only booleans.
export default (req: Request) => {
  const env = (name: string) => Netlify.env.get(name)
  return json(200, {
    serverKey: Boolean(siteKey(env)),
    passcode: passcodeSet(env),
    search: Boolean(searchKey(env)),
    paidUnlocked: paidUnlocked(req.headers.get("x-site-pass"), env),
  })
}

export const config: Config = { path: "/api/status" }
