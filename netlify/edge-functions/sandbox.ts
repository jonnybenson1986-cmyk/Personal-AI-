import type { Config } from "@netlify/edge-functions"
import { sandboxResponse } from "../shared/sandbox.ts"

// Served from here rather than as a file because the headers set for files (netlify.toml) say no
// page may be framed, and because this one needs a stricter policy than the app's.
export default () => sandboxResponse()

export const config: Config = { path: "/api/sandbox", method: "GET" }
