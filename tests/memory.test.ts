import assert from "node:assert/strict"
import { test } from "node:test"
import { addNote, MAX_NOTES, memoryBlock, mergeNotes, type Note, summaryOf } from "../src/lib/memory.ts"

test("notes are kept once, newest first, up to a limit", () => {
  let notes: Note[] = addNote([], "  Shop is in\nManchester ", "you")
  assert.equal(notes[0].text, "Shop is in Manchester")
  assert.equal(addNote(notes, "shop is in Manchester.", "x"), notes)
  assert.equal(addNote(notes, "  ", "x"), notes)
  notes = mergeNotes(notes, ["Sells lamps", "Shop is in Manchester"], "t1")
  assert.deepEqual(notes.map((n) => n.text), ["Sells lamps", "Shop is in Manchester"])
  // The server repeats its list on every poll: nothing new means the same list back.
  assert.equal(mergeNotes(notes, ["Sells lamps"], "t1"), notes)
  for (let i = 0; i < MAX_NOTES + 5; i++) notes = addNote(notes, `note ${i}`, "x")
  assert.equal(notes.length, MAX_NOTES)
})

test("a new task gets the notes that matter most to it, and recent results", () => {
  const note = (text: string, at: number): Note => ({ id: text, text, from: "you", at })
  const notes = [note("Brand colour is green", 3), note("Newsletter goes out on Fridays", 1)]
  const report = (text: string) => [{ kind: "plan", text: "The plan" }, { kind: "work", text }, { kind: "check", text: "Passed" }]
  const block = memoryBlock(
    notes,
    [
      { task: "Write a slogan", status: "done", at: 1, steps: report("## Summary\nPicked 'Light it up'.\n\n## Work\nLots of detail") },
      { task: "Unfinished", status: "error", at: 2, steps: report("half") },
    ],
    "Write this week's newsletter",
  )!
  assert.ok(block.indexOf("Newsletter goes out") < block.indexOf("Brand colour"))
  assert.match(block, /"Write a slogan" → Picked 'Light it up'\./)
  assert.doesNotMatch(block, /Lots of detail|Unfinished|Passed/)
  assert.equal(memoryBlock([], [], "x"), undefined)
  assert.ok(memoryBlock(Array.from({ length: 60 }, (_, i) => note(`${i} ${"x".repeat(290)}`, i)), [], "x")!.length < 7_000)
  assert.equal(summaryOf("Just text"), "Just text")
})
