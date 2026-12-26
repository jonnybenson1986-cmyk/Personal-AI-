// Turns a rough idea into a fuller prompt for the tool it's for, with the chat model (free by default).
import { ask } from "./media-ai"
import { specialistFor, withExpert } from "./roster"
import type { Area, Specialist } from "./specialists"
import { settings } from "./store"

export type PromptKind = "image" | "video" | "design" | "chat" | "agents" | "speech"

/** Which specialists know about each kind. Improving a chat message or a team's task needs none. */
const AREAS: Partial<Record<PromptKind, Area>> = { image: "image", video: "video", design: "design", speech: "audio" }

const GUIDE: Record<PromptKind, string> = {
  image: "an AI image generator. Describe the subject, setting, composition, lighting, colour and mood in 40 to 90 words of plain description.",
  video: "an AI video generator that makes one short continuous shot of a few seconds. Describe the subject, what moves and how, the camera movement, setting, lighting, and any sound, in 40 to 90 words. One scene, no cuts.",
  design: "an AI that designs web pages and graphics as HTML. Say who it's for, what it must contain (with believable example text), the visual style, colours and layout, in 50 to 120 words.",
  chat: "an AI assistant. Make the request specific: the goal, the useful context, the format and length wanted. Keep it as short as it can be.",
  agents: "a team of AI specialists. State the goal, who it's for, what should be delivered, and any limits, in at most 120 words. Don't invent facts: where something important is missing, write it as an assumption.",
  speech: "a text-to-speech voice, which reads it aloud word for word. If it's already a script, make it sound natural when spoken; if it's an idea, write the script. Short sentences, no headings, stage directions, emoji or links, and numbers as they're said. At most 180 words.",
}

export async function enhance(kind: PromptKind, text: string, signal?: AbortSignal): Promise<{ text: string; by?: Specialist }> {
  const area = AREAS[kind]
  const expert = area && (await specialistFor(text, area, { auto: settings.specialists !== false }))
  const reply = await ask(
    withExpert(
      `You improve prompts. Rewrite the user's idea as a better prompt for ${GUIDE[kind]} Keep everything they asked for and their language; add only what helps. Reply with only the new prompt: no title, quotes, options or explanation.`,
      expert,
    ),
    text,
    signal,
  )
  const clean = reply
    .trim()
    .replace(/^```\w*\n([\s\S]*?)\n?```$/, "$1")
    .replace(/^(?:\*\*)?(?:improved |new |enhanced )?prompt:?(?:\*\*)?:?\s*/i, "")
    .replace(/^["“]([\s\S]*)["”]$/, "$1")
    .trim()
  if (!clean) throw new Error("The AI didn't give a new prompt. Try again.")
  return { text: clean, by: expert?.who }
}
