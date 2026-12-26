import type { Config, Context } from "@netlify/edge-functions"
import { blobLimitStore } from "../shared/blobstore.ts"
import { limitResponse, visitorIp } from "../shared/limit.ts"
import { paidUnlocked } from "../shared/passcode.ts"
import { json } from "../shared/proxy.ts"
import { readAsk, SearchError, searchKey, searchWeb, withinShare } from "../shared/search.ts"

// Web search for replies the app is running itself (ones on the server call search.ts directly).
export default async (req: Request, context: Context) => {
  // Only this app's own pages may use it (browsers send this header).
  const from = req.headers.get("sec-fetch-site")
  if (from && from !== "same-origin") return json(403, { error: { message: "Not allowed." } })
  const env = (name: string) => Netlify.env.get(name)
  const key = searchKey(env)
  if (!key) return json(404, { error: { message: "Web search isn't set up on this site." } })
  const params = new URL(req.url).searchParams
  const ask = readAsk({ query: params.get("q"), news: params.get("news"), since: params.get("since") })
  if (typeof ask === "string") return json(400, { error: { message: ask } })
  const store = blobLimitStore()
  const over = await limitResponse(store, "search", visitorIp(req, context.ip), 10)
  if (over) return over
  if (!paidUnlocked(req.headers.get("x-site-pass"), env) && !(await withinShare(store))) return json(429, { error: { message: "Today's shared web searches are used up." } })
  try {
    return json(200, { results: await searchWeb(ask, key) })
  } catch (e) {
    if (e instanceof SearchError) return json(e.status, { error: { message: e.message } })
    throw e
  }
}

export const config: Config = { path: "/api/search" }
