// Background function (up to 15 minutes): generates one AI reply and saves it as it goes.
import { blobJobStore, blobLimitStore } from "../shared/blobstore.ts"
import { runJob, type JobSecrets, type Search } from "../shared/jobs.ts"
import { SearchError, searchKey, searchWeb, withinShare } from "../shared/search.ts"

export default async (req: Request) => {
  let body: { id?: string; secrets?: JobSecrets }
  try {
    body = await req.json()
  } catch {
    return
  }
  if (typeof body.id !== "string") return
  const env = (name: string) => Netlify.env.get(name)
  const key = searchKey(env)
  const search: Search | undefined = key
    ? async (ask, owner) => {
        if (!owner && !(await withinShare(blobLimitStore()))) throw new SearchError(429, "Today's shared web searches are used up.")
        return searchWeb(ask, key)
      }
    : undefined
  await runJob(body.id, body.secrets ?? {}, { store: blobJobStore(), env, siteUrl: new URL(req.url).origin, search })
}

// No custom path: the built-in /.netlify/functions/run-job address is never caught by redirects.
export const config = { background: true }
