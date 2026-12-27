import assert from "node:assert/strict"
import { existsSync, readFileSync } from "node:fs"
import { test } from "node:test"
import { type AgentIndex, ECC } from "../src/lib/agents.ts"
import { type Area, condenseBrief, pickSpecialist, pickTeam, rankSpecialists, specialistRules, stem } from "../src/lib/specialists.ts"

const { agents } = JSON.parse(readFileSync("public/agents/index.json", "utf8")) as AgentIndex
const brief = (slug: string) => readFileSync(`public/agents/${slug}.md`, "utf8")

/** Requests, and the specialists it would be right to give each to. None listed: nobody should take it. */
const CHAT: [string, ...string[]][] = [
  ["help me write a cover letter and fix my CV", "resume-tailor"],
  ["Is this employment contract fair? What should I watch out for?", "legal-document-review"],
  ["tell me about the orgins of the LDS church", "academic-historian"],
  ["tell me about the origins of the LDS church", "academic-historian"],
  ["Why did the Roman Empire fall?", "academic-historian"],
  ["How much tax do I pay as a sole trader on 60k?", "finance-tax-strategist"],
  ["my wordpress site is really slow", "engineering-wordpress-performance"],
  ["build a CMS for my blog", "engineering-cms-developer"],
  ["write a react component for a date picker", "engineering-frontend-developer"],
  ["this sql query takes 10 seconds, can you optimise it", "engineering-database-optimizer"],
  ["set up docker and github actions for my node app", "engineering-devops-automator"],
  ["REVIEW MY APP AND REPORT BACK WITH IMPROVEMENTS", "engineering-code-reviewer"],
  ["is my login page safe from xss", "security-appsec-engineer"],
  ["plan a tiktok strategy for my lamp shop", "marketing-tiktok-strategist"],
  ["write 5 linkedin posts about my new job", "marketing-linkedin-content-creator"],
  ["how do I improve my google ranking", "marketing-seo-specialist"],
  ["what should a plumber spend on google ads", "paid-media-ppc-strategist"],
  ["newsletter ideas for my shop", "marketing-email-strategist"],
  ["should I charge £30 or £40 for my course?", "specialized-pricing-analyst"],
  ["write a business plan for a coffee van", "business-strategist"],
  ["help me prepare a cash flow forecast", "finance-fpa-analyst", "chief-financial-officer"],
  ["categorise these expenses for my accountant", "finance-bookkeeper-controller"],
  ["is this t-test result significant, p = 0.04, n = 20", "academic-statistician"],
  ["I keep procrastinating. How do I build a habit?", "personal-growth-mentor"],
  ["translate this into Japanese: good morning", "language-translator"],
  ["reply to an angry customer about a late delivery", "customer-service"],
  ["write a job ad for a chef", "recruitment-specialist"],
  ["turn these meeting notes into actions", "project-management-meeting-notes-specialist"],
  ["make a project plan with milestones for a kitchen renovation", "project-manager-senior"],
  ["what's the climate of Warrnambool like", "academic-geographer"],
  ["design a logo for a bakery", "design-brand-guardian"],
  ["write a short story about a lighthouse keeper", "academic-narratologist"],
  ["how do I go about buying my first house", "real-estate-buyer-seller"],
  ["I'm looking after my mum, who has dementia", "healthcare-aging-parent-care-companion"],
  ["apply for a grant for our community garden", "grant-writer"],
  ["make a unity character controller", "unity-architect"],
  ["roblox obby script", "roblox-systems-scripter"],
  ["write a solidity erc20 token contract", "engineering-solidity-smart-contract-engineer"],
  ["penetration test checklist for my site", "security-penetration-tester"],
  ["gdpr privacy policy for my app", "data-privacy-officer"],
  ["which stocks should I research for dividends", "finance-investment-researcher"],
  ["write a sales proposal for a web design client", "sales-proposal-strategist"],
  ["cold email to get new clients", "sales-outbound-strategist", "sales-outreach"],
  ["chatbot that answers questions about my pdfs", "engineering-rag-pipeline-engineer"],
  ["improve this prompt: write a poem", "engineering-prompt-engineer"],
  ["arduino code to blink an led", "engineering-embedded-firmware-engineer"],
  ["make a map of my delivery routes with leaflet", "gis-web-gis-developer"],
  ["kinship systems and marriage rules among Pacific societies", "academic-anthropologist"],
  ["set up Salesforce objects and flows for our leads", "specialized-salesforce-architect"],
  ["create a spreadsheet to track my spending", "support-finance-tracker"],
  ["why is my website not showing on google", "marketing-seo-specialist"],
  ["how can I get more people into my cafe", "marketing-growth-hacker"],
  ["LOOK AT THIS SITE AND TELL ME PROS AND CONS", "design-ux-researcher"],
  ["my boss is making me miserable, what should I do", "organizational-psychologist"],
  ["make me a snake game in html", "engineering-frontend-developer"],
  ["write a python script to rename files", "engineering-rapid-prototyper"],
  ["what does this error mean: TypeError undefined is not a function", "engineering-minimal-change-engineer"],
  ["is this email a scam", "security-threat-intelligence-analyst"],
  ["analyse the attached csv", "support-analytics-reporter"],
  ["what are the laws about fishing in Victoria", "support-legal-compliance-checker"],
  ["make a powerpoint about our new product", "specialized-document-generator"],
  ["how should I structure the database for a booking system", "engineering-database-optimizer"],
  ["what happened at the battle of hastings", "academic-historian"],
  ["create a tone of voice guide for my brand", "design-brand-guardian"],
  ["why does my node server run out of memory", "engineering-backend-architect"],
  // Nobody's speciality in particular.
  ["hi"],
  ["what are your parameters"],
  ["what can you do"],
  ["tell me a joke"],
  ["Explain a tricky concept simply"],
  ["What is 48,217 × 9,736, minus 15% of 2,340,981?"],
  ["how many days until christmas"],
  ["connect to github"],
  ["can you connect to github repo ?"],
  ["write a haiku about rain"],
  ["what's the weather in Leeds"],
  ["who won the world cup in 2022"],
  ["give me a recipe for pancakes"],
  ["what time is it in Tokyo"],
  ["yes please"],
  ["make it shorter"],
  ["thanks, that's perfect"],
  ["Plan a 3-day trip to Lisbon"],
  ["how does photosynthesis work"],
  ["write a wedding speech for my brother"],
  ["what's wrong with my car, it makes a clicking noise"],
  ["how do I fix a leaking tap"],
  ["best way to learn guitar"],
  ["what are the rules of cricket"],
  ["how do I tie a tie"],
  ["I feel sad today"],
  ["recommend a good book"],
]

const OTHERS: [Area, string, ...string[]][] = [
  ["code", "add dark mode to the settings page", "engineering-frontend-developer"],
  ["code", "speed up the product list query", "engineering-database-optimizer"],
  ["code", "write tests for the cart", "testing-test-automation-engineer"],
  ["code", "update the readme", "engineering-technical-writer"],
  ["code", "make the site accessible to screen readers", "testing-accessibility-auditor"],
  ["code", "translate the app into French", "engineering-i18n-engineer"],
  ["code", "add stripe checkout", "engineering-payments-billing-engineer"],
  ["code", "are there any security issues in this file", "security-appsec-engineer"],
  ["code", "rename this variable", "engineering-minimal-change-engineer"],
  ["code", "explain what this file does", "engineering-codebase-onboarding-engineer"],
  ["code", "make the build faster", "testing-performance-benchmarker"],
  ["design", "a landing page for a vintage lamp shop", "design-ui-designer"],
  ["design", "a logo for Harbour Lamps", "design-brand-guardian"],
  ["design", "a playful 404 page", "design-whimsy-injector"],
  ["design", "a poster for a jazz night", "design-visual-storyteller"],
  ["design", "something blue", "design-ui-designer"],
  ["image", "a fox in the snow", "design-image-prompt-engineer"],
  ["image", "inclusive picture of diverse people at work", "design-inclusive-visuals-specialist"],
  ["video", "a drone shot over cliffs", "design-visual-storyteller"],
  ["video", "a tiktok about my shop", "marketing-tiktok-strategist"],
  ["cowork", "categorise the transactions in this spreadsheet", "finance-bookkeeper-controller"],
  ["cowork", "compare these two contracts", "legal-document-review"],
  ["cowork", "what do these files say"],
]

test("everyone named for a kind of request exists, and every agent has keywords and a brief", () => {
  const slugs = new Set(agents.map((a) => a.slug))
  const source = readFileSync("src/lib/specialists.ts", "utf8")
  const table = source.slice(source.indexOf("const SCOPES"), source.indexOf("const COMMON"))
  const named = [...table.matchAll(/"([a-z0-9]+(?:-[a-z0-9]+)+)"/g)].map((m) => m[1]).filter((s) => !["game-development", "spatial-computing"].includes(s))
  assert.ok(named.length > 120)
  assert.deepEqual(named.filter((s) => !slugs.has(s)), [])
  assert.deepEqual(agents.filter((a) => (a.division !== ECC && (a.keywords?.length ?? 0) < 8) || !existsSync(`public/agents/${a.slug}.md`)).map((a) => a.slug), [])
})

test("requests go to the right specialist, and to nobody when nobody fits", () => {
  const wrong = [...CHAT.map(([q, ...want]) => ["chat", q, ...want] as [Area, string, ...string[]]), ...OTHERS].flatMap(([area, q, ...want]) => {
    const got = pickSpecialist(agents, q, area)?.slug
    return (want.length ? want.includes(got ?? "") : !got) ? [] : [`${area}: "${q}" went to ${got ?? "nobody"}, not ${want[0] ?? "nobody"} (${rankSpecialists(agents, q, area).slice(0, 3).map((m) => `${m.agent.slug} ${m.score.toFixed(1)}`).join(", ")})`]
  })
  assert.deepEqual(wrong, [])
})

test("any specialist can be reached by describing what they do", () => {
  // Their own description, without their name, should bring up nearly all of them. (ECC's are found
  // by their language or job instead: tested below.)
  const missed = agents.filter((a) => a.division !== ECC && !rankSpecialists(agents, a.description, "chat").slice(0, 3).some((m) => m.agent.slug === a.slug))
  assert.ok(missed.length <= 3, `not found: ${missed.map((a) => a.slug).join(", ")}`)
})

test("a short follow-up stays with whoever is on it, unless it calls for somebody else", () => {
  assert.equal(pickSpecialist(agents, "make it shorter", "chat", "marketing-linkedin-content-creator")?.slug, "marketing-linkedin-content-creator")
  assert.equal(pickSpecialist(agents, "now write a job ad for a chef", "chat", "marketing-linkedin-content-creator")?.slug, "recruitment-specialist")
  assert.equal(pickSpecialist(agents, "Here's something else altogether that I have been wondering about for a while, namely pancakes", "chat", "marketing-linkedin-content-creator"), undefined)
})

test("a team brings different skills", () => {
  const team = pickTeam(agents, "Launch my new online shop: write the business plan, design a logo, build the react website and plan the instagram posts", 4).map((a) => a.slug)
  assert.equal(team.length, 4)
  for (const slug of ["business-strategist", "design-brand-guardian", "engineering-frontend-developer", "marketing-instagram-curator"]) assert.ok(team.includes(slug), `${slug} in ${team}`)
  // Whoever builds on somebody else's work comes after them.
  assert.ok(team.indexOf("design-brand-guardian") < team.indexOf("engineering-frontend-developer") && team.indexOf("engineering-frontend-developer") < team.indexOf("marketing-instagram-curator"), team.join())
  const audit = pickTeam(agents, "audit my website for security and accessibility").map((a) => a.slug)
  for (const slug of ["security-appsec-engineer", "testing-accessibility-auditor"]) assert.ok(audit.includes(slug), `${slug} in ${audit}`)
  assert.deepEqual(pickTeam(agents, "hi"), [])
})

test("briefs are cut to what matters, and say how they rank with the other rules", () => {
  for (const a of agents) {
    const short = condenseBrief(brief(a.slug))
    assert.ok(short.length <= 7_100, `${a.slug} ${short.length}`)
    assert.equal((short.match(/^```/gm)?.length ?? 0) % 2 === 0 || brief(a.slug).length > 7_000, true, a.slug)
  }
  const cms = condenseBrief(brief("engineering-cms-developer"))
  assert.match(cms, /Never fight the CMS/)
  assert.doesNotMatch(cms, /register_post_type/)
  const rules = specialistRules({ name: "Historian" }, "Be exact.")
  assert.match(rules, /^# Specialist\n.*as the Historian/)
  assert.match(rules, /they come first/)
})

test("words meet their other forms", () => {
  for (const [a, b] of [["taxes", "tax"], ["designing", "design"], ["companies", "company"], ["planned", "planning"], ["prices", "price"]]) assert.equal(stem(a), stem(b), `${a} ${b}`)
})

test("ECC's agents come in for their own language or job, and stay out of everything else", () => {
  const wants: [Area, string, string][] = [
    ["chat", "Can you review my Rust code?", "ecc-rust-reviewer"],
    ["code", "review this vue component", "ecc-vue-reviewer"],
    ["chat", "look over my Django app's code before I launch", "ecc-django-reviewer"],
    ["chat", "Check this SQL query, it's slow", "ecc-database-reviewer"],
    ["chat", "audit my C++ class for memory problems", "ecc-cpp-reviewer"],
    ["cowork", "critique these C# files", "ecc-csharp-reviewer"],
    ["chat", "my kotlin project won't compile", "ecc-kotlin-build-resolver"],
    ["code", "Rust borrow checker error, help", "ecc-rust-build-resolver"],
    ["chat", "xcode build failed with a linker error", "ecc-swift-build-resolver"],
    ["code", "the TypeScript build fails with a type error", "ecc-build-error-resolver"],
    ["chat", "Plan my home network with a Pi-hole", "ecc-homelab-architect"],
    ["code", "find the dead code in this repo", "ecc-refactor-cleaner"],
    ["code", "are any errors swallowed in here?", "ecc-silent-failure-hunter"],
    ["chat", "teach me test-driven development", "ecc-tdd-guide"],
  ]
  assert.deepEqual(wants.filter(([area, q, slug]) => pickSpecialist(agents, q, area)?.slug !== slug).map(([area, q]) => `${q}: ${pickSpecialist(agents, q, area)?.slug}`), [])
  const not: [Area, string][] = [
    ["chat", "should I take the driving test first?"],
    ["chat", "how do I get rust off my car?"],
    ["chat", "I want to go to Java, review my itinerary"],
    ["chat", "review my essay about the open sea"],
    ["chat", "write a python script that renames files"],
    ["chat", "review my code"],
    ["design", "review this react component's look"],
    ["image", "a poster about rust code"],
    ["chat", "my washing machine won't build up pressure"],
  ]
  assert.deepEqual(not.map(([area, q]) => [q, pickSpecialist(agents, q, area)] as const).filter(([, a]) => a?.division === ECC).map(([q, a]) => `${q}: ${a!.slug}`), [])
  // Choosing one by hand, and staying with them for a short follow-up, works like for anyone else.
  assert.equal(pickSpecialist(agents, "make it shorter", "chat", "ecc-go-reviewer")?.slug, "ecc-go-reviewer")
})

test("ECC's agents don't change who the others are found by", () => {
  const before = agents.filter((a) => a.division !== ECC)
  const asked = [...CHAT.map(([q]) => ["chat", q] as [Area, string]), ...OTHERS.map(([area, q]) => [area, q] as [Area, string])]
  assert.ok(before.length < agents.length)
  assert.deepEqual(asked.filter(([area, q]) => pickSpecialist(before, q, area)?.slug !== pickSpecialist(agents, q, area)?.slug), [])
})
