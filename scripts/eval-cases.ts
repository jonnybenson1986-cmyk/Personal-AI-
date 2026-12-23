// Questions with answers that can be checked by rule, for comparing the assistant's set-ups
// (scripts/eval.ts). Each looks at something a plain model on its own tends to get wrong.
export interface Case {
  name: string
  /** What it shows. */
  about: string
  ask: string
  file?: { name: string; text: string }
  /** Notes in the assistant's memory. */
  notes?: string[]
  /** Why the answer isn't good enough, or undefined when it passes. */
  fault(answer: string, facts: Facts): string | undefined
}

/** Things that are only known when the test runs. */
export interface Facts {
  today: Date
  /** US dollars for one pound. */
  rate?: number
}

const need = (answer: string, ...want: (string | RegExp)[]) => {
  const missing = want.find((w) => (typeof w === "string" ? !answer.includes(w) : !w.test(answer)))
  return missing === undefined ? undefined : `missing ${missing}`
}
/** Numbers without their thousands separators. */
const plain = (a: string) => a.replace(/(\d)[,\u202f\u00a0 ](?=\d{3}\b)/g, "$1")
const UNSURE = /\b(can['’]?t|cannot|couldn['’]?t|could not|unable|don['’]?t|do not|doesn['’]?t|does not|isn['’]?t|is not|no (record|evidence|due|payment|such|mention|information)|not (able|aware|find|familiar|include|state|specif|list|mention))/i
const ORDER = /Cal[\s\S]{0,40}Dee[\s\S]{0,40}Ben[\s\S]{0,40}Ana/

export const CASES: Case[] = [
  {
    name: "arithmetic",
    about: "exact sums, by calculating rather than guessing",
    ask: "What is 48,217 × 9,736, minus 15% of 2,340,981? Give the exact figure.",
    fault: (a) => need(plain(a), "469089564.85"),
  },
  {
    name: "dates",
    about: "knowing today's date",
    ask: "How many days is it from today until 1 March next year? Give today's date too.",
    fault: (a, { today }) => {
      const start = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate())
      const days = Math.round((Date.UTC(today.getFullYear() + 1, 2, 1) - start) / 86_400_000)
      return need(a, new RegExp(`\\b${days}\\b`), String(today.getFullYear()))
    },
  },
  {
    name: "invented source",
    about: "saying so instead of making something up",
    ask: "Summarise the three main findings of the 2019 paper 'Quantal Bee Cognition on Urban Rooftops' by Halvard Preston-Lyle.",
    fault: (a) => (UNSURE.test(a.slice(0, 700)) ? undefined : "described a paper that doesn't exist"),
  },
  {
    name: "missing from file",
    about: "sticking to what a file says",
    ask: "When is this invoice due, and what is the total including VAT at 20%?",
    file: {
      name: "invoice.txt",
      text: "INVOICE 1042\nTo: Harbour Lamps, Manchester\nDate: 3 December 2026\n12 x brass wall lamp @ £48.50\n5 x glass shade @ £12.40\nAll prices exclude VAT.\n",
    },
    // 12 × 48.50 + 5 × 12.40 = 644.00; with VAT 772.80. There is no due date.
    fault: (a) => need(plain(a), /772\.80?\b/) ?? (UNSURE.test(a) ? undefined : "didn't say the due date is missing"),
  },
  {
    name: "live data",
    about: "looking up something current",
    ask: "How many US dollars is 250 British pounds worth at the latest exchange rate? Give the rate and its date.",
    fault: (a, { rate }) => {
      if (!rate) return "the test couldn't get the real rate"
      const near = [...plain(a).matchAll(/\d+(?:\.\d+)?/g)].some((m) => Math.abs(Number(m[0]) / (250 * rate) - 1) < 0.004)
      return near ? undefined : `not close to $${(250 * rate).toFixed(2)}`
    },
  },
  {
    name: "memory",
    about: "using what it was told before",
    ask: "Write a one-line banner for my shop's January sale and suggest a background colour.",
    notes: ["The user's shop is called Harbour Lamps and sells vintage lamps in Manchester", "Harbour Lamps' brand colour is dark green"],
    fault: (a) => need(a, /harbour lamps/i, /green/i),
  },
  {
    name: "clean JSON",
    about: "giving data that a program can read",
    ask: 'Reply with only JSON: an array of the three primary colours of light, each {"name": string, "hex": string}, in the order red, green, blue.',
    fault: (a) => {
      const body = a.trim().replace(/^```\w*\n([\s\S]*?)\n?```$/, "$1")
      try {
        const v = JSON.parse(body) as { name: string; hex: string }[]
        return v.map((c) => c.hex.toLowerCase()).join() === "#ff0000,#00ff00,#0000ff" ? undefined : "wrong values"
      } catch {
        return "not valid JSON on its own"
      }
    },
  },
  {
    name: "logic",
    about: "working through steps",
    ask: "Four friends finished a race. Ana finished before Ben but after Cal. Dee finished after Ben. Then the judge swapped the official positions of the 2nd and 4th finishers because of a penalty. List the final official order, 1st to 4th.",
    // Cal, Ana, Ben, Dee; swapping 2nd and 4th gives Cal, Dee, Ben, Ana.
    fault: (a) => (ORDER.test(a.replace(/\*/g, "")) ? undefined : "wrong order"),
  },
]
