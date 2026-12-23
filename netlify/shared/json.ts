// Getting JSON out of a model that can be relied on. The provider is asked to hold the answer to
// a schema, but not every model can, so it's found, checked, and asked for again if it's wrong.
import { misfit } from "./schema.ts"
import { jsonIn } from "./team.ts"
import type { Shape } from "./toolloop.ts"

/** The answer in a reply if it fits the shape, or what's wrong with it. */
export function readShape(reply: string, shape: Shape): { value: Record<string, unknown> } | { problem: string } {
  const value = jsonIn(reply)
  if (!value) return { problem: "there was no JSON object in the reply" }
  const problem = misfit(value, shape.schema)
  return problem ? { problem } : { value }
}

/** Asks for JSON, and once more, saying what was wrong, if it doesn't fit. Undefined if it never does. */
export async function readyJson<T extends { text: string }>(messages: unknown[], shape: Shape, call: (messages: unknown[], into: T) => Promise<unknown>, blank: () => T): Promise<Record<string, unknown> | undefined> {
  let conversation = messages
  for (let attempt = 0; attempt < 2; attempt++) {
    const into = blank()
    await call(conversation, into)
    const got = readShape(into.text, shape)
    if ("value" in got) return got.value
    conversation = [...messages, { role: "assistant", content: into.text || "(nothing)" }, { role: "user", content: `That can't be used: ${got.problem}. Reply again with only the JSON object asked for.` }]
  }
  return undefined
}
