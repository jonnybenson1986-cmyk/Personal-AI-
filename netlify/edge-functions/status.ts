import type { Config } from "@netlify/edge-functions"
import { senderFor } from "../shared/email.ts"
import { paidUnlocked, passcodeSet } from "../shared/passcode.ts"
import { json, siteKey } from "../shared/proxy.ts"
import { searchKey } from "../shared/search.ts"

// Tells the app whether the site has its own OpenRouter key, whether a passcode for paid
// models is set, whether it can search the web and send email, and whether this device's pass is
// still good. Only yes or no, except that the owner's own devices see the address email is from.
export default (req: Request) => {
  const env = (name: string) => Netlify.env.get(name)
  const owner = paidUnlocked(req.headers.get("x-site-pass"), env)
  const sender = senderFor(env)
  return json(200, {
    serverKey: Boolean(siteKey(env)),
    passcode: passcodeSet(env),
    search: Boolean(searchKey(env)),
    paidUnlocked: owner,
    email: !("missing" in sender),
    // Who it's from, or what's still to be set: for the owner alone.
    ...(owner ? ("missing" in sender ? { emailNeeds: sender.missing } : { emailFrom: sender.from }) : {}),
  })
}

export const config: Config = { path: "/api/status" }
