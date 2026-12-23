// Checking JSON from a model before anything acts on it: tool arguments, plans and verdicts.
// Covers the parts of JSON Schema this app uses. Pure, unit tested.

export interface Schema {
  type?: "object" | "array" | "string" | "number" | "integer" | "boolean"
  description?: string
  properties?: Record<string, Schema>
  required?: string[]
  additionalProperties?: boolean
  items?: Schema
  enum?: (string | number)[]
}

const kind = (v: unknown) => (Array.isArray(v) ? "array" : v === null ? "null" : typeof v)

/** What's wrong with a value, in words the model can act on; undefined when it fits. `name` is what to call the whole thing. */
export function misfit(value: unknown, schema: Schema, name = "the answer", path = ""): string | undefined {
  const where = path || name
  if (schema.type) {
    const is = kind(value)
    const fits = schema.type === "integer" ? Number.isInteger(value) : schema.type === is
    if (!fits) return `${where} should be ${/^[aeiou]/.test(schema.type) ? "an" : "a"} ${schema.type}, not ${is}`
  }
  if (schema.enum && !schema.enum.includes(value as string)) return `${where} should be one of: ${schema.enum.join(", ")}`
  if (schema.type === "array" && schema.items) {
    for (const [i, item] of (value as unknown[]).entries()) {
      const bad = misfit(item, schema.items, name, `${where}[${i}]`)
      if (bad) return bad
    }
  }
  if (schema.type === "object") {
    const o = value as Record<string, unknown>
    const missing = schema.required?.find((k) => o[k] === undefined)
    if (missing) return `${where} ${where === "the arguments" ? "are" : "is"} missing "${missing}"`
    for (const [k, inner] of Object.entries(schema.properties ?? {})) {
      const bad = o[k] === undefined ? undefined : misfit(o[k], inner, name, path ? `${path}.${k}` : `"${k}"`)
      if (bad) return bad
    }
  }
  return undefined
}

/**
 * A tool call's arguments, read and checked. Small slips that are clear anyway are put right
 * ("5" for 5), since smaller models make them all the time; anything else is explained.
 */
export function readArgs(text: string, schema: Schema): { args: Record<string, unknown> } | { problem: string } {
  let args: Record<string, unknown>
  try {
    args = JSON.parse(text || "{}") as Record<string, unknown>
  } catch {
    return { problem: "the arguments weren't valid JSON" }
  }
  if (kind(args) !== "object") return { problem: "the arguments should be a JSON object" }
  for (const [k, s] of Object.entries(schema.properties ?? {})) {
    const v = args[k]
    if (v === null) delete args[k]
    else if ((s.type === "number" || s.type === "integer") && typeof v === "string" && v.trim() && Number.isFinite(Number(v))) args[k] = Number(v)
    else if (s.type === "string" && typeof v === "number") args[k] = String(v)
  }
  const problem = misfit(args, { ...schema, type: "object" }, "the arguments")
  return problem ? { problem } : { args }
}
