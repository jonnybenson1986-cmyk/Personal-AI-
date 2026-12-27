// Which of the app's specialists suits a request, in any part of the app. It's worked out on
// this device from the words used and what each agent covers, so it costs no AI request. When
// nobody clearly fits, nobody is picked: the wrong specialist is worse than none. Pure, unit
// tested against a list of real-looking requests (tests/specialists.test.ts).
import { fitText } from "../../netlify/shared/team.ts"
import { type AgentInfo, ECC } from "./agents.ts"

export type Area = "chat" | "code" | "design" | "cowork" | "image" | "video" | "audio"

/** An agent as it's shown beside the work it did. */
export type Specialist = Pick<AgentInfo, "slug" | "name" | "emoji">

export interface Match {
  agent: AgentInfo
  score: number
}

interface Scope {
  /** Divisions that do this kind of work; everyone when it isn't given. */
  divisions?: string[]
  /** Agents from other divisions who do it too. */
  also?: string[]
  /** Who does it when nobody stands out. */
  otherwise?: string
}

const SCOPES: Record<Area, Scope> = {
  chat: {},
  cowork: {},
  code: {
    divisions: ["engineering", "security", "testing", "game-development", "gis", "spatial-computing"],
    also: ["specialized-mcp-builder", "specialized-salesforce-architect", "specialized-codebase-archaeologist", "specialized-workflow-architect", "specialized-fedramp-rmf-compliance", "lsp-index-engineer", "product-dx-engineer", "design-ux-architect", "design-ui-designer", "design-whimsy-injector", "marketing-seo-specialist", "marketing-aeo-foundations", "paid-media-tracking-specialist"],
    otherwise: "engineering-minimal-change-engineer",
  },
  design: {
    divisions: ["design"],
    also: ["paid-media-creative-strategist", "marketing-carousel-growth-engine", "marketing-instagram-curator", "gis-cartography-designer", "engineering-data-visualization-engineer", "testing-accessibility-auditor", "marketing-app-store-optimizer", "specialized-document-generator"],
    otherwise: "design-ui-designer",
  },
  image: {
    divisions: ["design"],
    also: ["paid-media-creative-strategist", "marketing-instagram-curator", "marketing-carousel-growth-engine", "technical-artist", "game-designer", "roblox-avatar-creator", "gis-cartography-designer"],
    otherwise: "design-image-prompt-engineer",
  },
  video: {
    divisions: [],
    also: ["design-visual-storyteller", "marketing-short-video-editing-coach", "marketing-video-optimization-specialist", "marketing-tiktok-strategist", "paid-media-creative-strategist", "narrative-designer"],
    otherwise: "design-visual-storyteller",
  },
  audio: {
    divisions: [],
    also: ["marketing-podcast-strategist", "marketing-global-podcast-strategist", "game-audio-engineer", "specialized-focus-music-architect", "engineering-voice-ai-integration-engineer"],
  },
}

/**
 * Everyday ways of asking, and who handles them. People say "my CV", not "resume tailoring", and
 * agents' own descriptions don't. The first in each list is preferred.
 */
const ASKS: [RegExp, ...string[]][] = [
  // Work and documents
  [/\b(cv|resume|résumé|cover letter|curriculum vitae)s?\b/, "resume-tailor"],
  [/\b(contract|nda|non-disclosure|clause|lease|tenancy agreement|terms and conditions|legal letter)s?\b(?!or)/, "legal-document-review"],
  [/\b(gdpr|privacy policy|data protection|ccpa)\b/, "data-privacy-officer", "engineering-privacy-engineer"],
  [/\b(job (ad|advert|description|post)|interview questions|recruit(ing|ment)?|hir(e|ing) (a|an|someone|staff|for))\b/, "recruitment-specialist"],
  [/\b(new starter|onboard(ing)? (a |the )?(new )?(employee|staff|hire)s?)\b/, "hr-onboarding"],
  [/\b(meeting notes|minutes of|action items from)\b/, "project-management-meeting-notes-specialist"],
  [/\b(project plan|milestones?|gantt|project timeline|work breakdown)\b/, "project-manager-senior", "project-management-project-shepherd"],
  [/\b(grant (application|proposal|funding)|apply for (a |the )?grants?|grants? for)\b/, "grant-writer"],
  [/\b(translat(e|ion|ing)|in(to)? (french|spanish|german|italian|japanese|chinese|mandarin|korean|portuguese|arabic|hindi|russian|dutch|polish|turkish|greek))\b/, "language-translator"],
  [/\b(training (course|programme|program|manual|materials?)|course outline|lesson plan|workshop)\b/, "corporate-training-designer"],
  [/\b(executive summary|board paper|one[- ]pager)\b/, "support-executive-summary-generator"],
  // Money and business
  [/\b(tax(es)?|vat|gst|hmrc|irs|ato|self[- ]assessment|deductib\w+|sole trader|capital gains)\b/, "finance-tax-strategist"],
  [/\b(bookkeep\w*|ledger|reconcil\w+|categori[sz]e (these |my |the )?(expenses|transactions)|chart of accounts|receipts)\b/, "finance-bookkeeper-controller"],
  [/\b(cash ?flow|budget(ing|s)? (for|forecast|my|our|plan)|financial forecast|forecast (sales|revenue|cash)|break[- ]even)\b/, "finance-fpa-analyst", "chief-financial-officer"],
  [/\b(stocks?|shares|etfs?|dividends?|portfolio of|invest(ing|ment|ments)?|bonds|index funds?)\b/, "finance-investment-researcher"],
  [/\b(balance sheet|profit and loss|p&l|valuation|financial (model|statements?|ratios?)|dcf)\b/, "finance-financial-analyst"],
  [/\b(invoices?|supplier payments?|accounts payable)\b/, "accounts-payable-agent", "finance-bookkeeper-controller"],
  [/\b(business (plan|model|idea|strategy)|start(ing)? (a|my|our) (business|company|shop)|startup|competitive advantage|market entry|swot)\b/, "business-strategist"],
  [/\b(pric(e|es|ing) (my|our|for|a|strategy|model|tiers?)|(how much|what) (should|to|do|can) (i|we) charge|should i charge|what to charge)\b/, "specialized-pricing-analyst"],
  [/\b(mortgage|loan application|remortgage)s?\b/, "loan-officer-assistant"],
  [/\b((buy(ing)?|sell(ing)?|first) (a |my |our |the )?(first |new )?(house|home|flat|apartment|property)|real estate|estate agent|property (market|listing))\b/, "real-estate-buyer-seller"],
  [/\b(supply chain|suppliers?|procurement|inventory|warehouse|logistics)\b/, "supply-chain-strategist"],
  [/\b(track(ing)? (my |our )?(spend\w*|expenses|finances|money)|household budget|personal finances?|save money)\b/, "support-finance-tracker"],
  // Customers and sales
  [/\b((angry|upset|unhappy|difficult) (customer|client)|customer (complaint|complained|email|service|support)|repl(y|ies) to (a|an|my|this|the) (\w+ )?(customer|review))\b/, "customer-service", "support-support-responder"],
  [/\b(refunds?|returns policy)\b/, "retail-customer-returns", "customer-service"],
  [/\b(cold (email|call|outreach)|get(ting)? (new |more )?(clients|customers|leads)|find(ing)? (new )?(clients|leads))\b/, "sales-outbound-strategist", "sales-outreach"],
  [/\b((sales|client|project) proposal|rfp|tender|quote for a client|win (this|the) bid)\b/, "sales-proposal-strategist"],
  [/\b(crm|sales pipeline|deals? stage)\b/, "sales-pipeline-analyst"],
  // Marketing
  [/\b((get|getting|attract\w*|bring in|find) more (people|customers|sales|bookings|visitors|traffic|followers|users)|grow (my|our) \w+|promot(e|ing) (my|our)|marketing (plan|strategy|ideas)|market (my|our))\b/, "marketing-growth-hacker"],
  [/\b(show(ing)?( up)?|appear\w*|find|found|visible) (on|in) google\b|\bgoogle (search console|search results)\b/, "marketing-seo-specialist"],
  [/\b(seo|rank(ing|ings)? (on|in) google|google rank(ing|ings)?|search rankings?|keyword research|meta description|backlinks?)\b/, "marketing-seo-specialist"],
  [/\b(chatgpt|ai (answers|overviews?|search)|llms?\.txt) .*\b(mention|cite|visib|recommend|rank|show)\w*\b/, "marketing-ai-citation-strategist", "marketing-agentic-search-optimizer"],
  [/\btik ?tok\b/, "marketing-tiktok-strategist"],
  [/\b(instagram|insta|reels)\b/, "marketing-instagram-curator"],
  [/\blinked ?in\b/, "marketing-linkedin-content-creator"],
  [/\breddit\b/, "marketing-reddit-community-builder"],
  [/\b(twitter|tweets?|x (thread|post)s?)\b/, "marketing-twitter-engager"],
  [/\b(youtube|video (title|thumbnail)s?|watch time)\b/, "marketing-video-optimization-specialist"],
  [/\bpodcasts?\b/, "marketing-podcast-strategist"],
  [/\b(newsletters?|email (campaign|marketing|sequence|list|blast)s?|mailchimp|open rates?)\b/, "marketing-email-strategist"],
  [/\b(google ads|adwords|ppc|pay[- ]per[- ]click|cost per click|search ads)\b/, "paid-media-ppc-strategist"],
  [/\b(facebook ads?|meta ads?|instagram ads?|paid social|ad creative|ad copy)\b/, "paid-media-paid-social-strategist", "paid-media-creative-strategist"],
  [/\b(social media|content calendar|social posts?)\b/, "marketing-social-media-strategist"],
  [/\b(press release|journalists?|media coverage|public relations)\b/, "marketing-pr-communications-manager"],
  [/\b(app store|play store) (listing|optimi[sz]ation|screenshots?|description)\b/, "marketing-app-store-optimizer"],
  [/\b(blog (post|article)s?|write (an? )?(article|copy)|product descriptions?|web(site)? copy)\b/, "marketing-content-creator"],
  [/\b(my (book|memoir|novel)|co-?writ\w+ a book|book (outline|chapter|proposal))\b/, "marketing-book-co-author"],
  // Knowing things
  [/\b(histor(y|ical|ian)|ori?gi?ns? of|ancient|medieval|middle ages|(1[0-9])(th)? century|(19|18|17)\d\ds|(world|civil|cold) war|(battle|siege|treaty|reign) of|empires?|dynasty|revolution|founded in|founding of)\b/, "academic-historian"],
  [/\b(geograph(y|ic|ical)|climate (of|in)|capital (city )?of|population of|rivers?|mountains?|coastline|terrain|where (is|are) .*\b(located|city|town|country|region))\b/, "academic-geographer"],
  [/\b(statistic(s|al|ally)?|p[- ]?value|p ?[=<] ?0?\.\d+|t-?test|regression|standard deviation|sample size|confidence interval|correlation|significan(t|ce) .*\b(test|result|difference|sample))\b/, "academic-statistician"],
  [/\b(psycholog(y|ical|ist)|personality (type|disorder|test)|cognitive bias|attachment style|trauma|motivat\w+ of)\b/, "academic-psychologist"],
  [/\b(procrastinat\w+|build(ing)? (a |good |better )?habits?|self[- ]improvement|life goals?|confidence|work[- ]life balance)\b/, "personal-growth-mentor", "academic-psychologist"],
  [/\b(cultures?|rituals?|traditions?|kinship|folklore|customs of)\b/, "academic-anthropologist"],
  [/\b(short story|plot (twist|hole|of)?|character arc|screenplay|story ?telling|narrative|write (me )?a (story|scene|tale))\b/, "academic-narratologist", "narrative-designer"],
  [/\b(research (paper|review|question|synthesis)|literature review|systematic review|studies (show|on|about))\b/, "research-synthesist"],
  [/\b(clinical (trial|evidence|guideline)s?|meta-analysis|treatment options?)\b/, "healthcare-clinical-evidence-agent"],
  [/\b((my|our|elderly|ageing|aging) (mum|mom|mother|dad|father|parents?|gran\w*|nan)\b.*\b(care|dementia|alzheimer\w*|home|falls?|carer|looking after)|(care|dementia|looking after|caring) .*\b(mum|mom|mother|dad|father|parents?|gran\w*))\b/, "healthcare-aging-parent-care-companion"],
  [/\b(study(ing)? abroad|student visa|overseas universit\w+)\b/, "study-abroad-advisor"],
  [/\b((my|our) (boss|manager|colleague|co-?worker|team)s? (is|are|keeps?|won't|never|always)|toxic workplace|burn(ed|t)?[- ]?out)\b/, "organizational-psychologist"],
  [/\b(structural (engineer\w*|calculation|analysis)|load[- ]bearing|retaining wall|reinforced concrete|steel beams?)\b/, "specialized-civil-engineer"],
  [/\b(cable siz\w+|circuit breaker|three[- ]phase|earthing|solar (panel|array)s?|generator siz\w+|electrical (load|installation|engineer\w*))\b/, "engineering-electrical-engineer"],
  [/\b(esg|carbon (footprint|emissions|neutral)|net zero|sustainability (report|plan|strategy))\b/, "esg-sustainability-officer"],
  // Building software
  [/\b(word ?press|gutenberg|elementor)\b.*\b(slow|speed|performance|faster|caching|lighthouse)\b|\b(slow|speed up|faster)\b.*\bword ?press\b/, "engineering-wordpress-performance", "engineering-cms-developer"],
  [/\b(woo ?commerce)\b/, "engineering-wordpress-shopping-cart"],
  [/\b(cms|content management system|word ?press|drupal|headless cms)\b/, "engineering-cms-developer"],
  [/\b(sql|postgres(ql)?|mysql|sqlite|slow quer(y|ies)|quer(y|ies) .*\b(slow|speed|seconds|faster)|speed up .*\bquer(y|ies)|database (index|schema|design|structure|table)(es|s)?|(structure|design|model|normali[sz]e) (the |a |my |our )?(database|tables|schema))\b/, "engineering-database-optimizer"],
  [/\b(docker(file)?|kubernetes|k8s|ci\/?cd|github actions?|terraform|deploy(ment)? pipeline|helm|jenkins)\b/, "engineering-devops-automator"],
  [/\b(rest api|graphql|back[- ]?end|micro ?services?|server[- ]side|webhooks?|api (design|endpoint)s?)\b/, "engineering-backend-architect"],
  [/\b(stripe|pay ?pal|check ?out|payment (gateway|integration|flow)|subscriptions? billing)\b/, "engineering-payments-billing-engineer"],
  [/\b(log ?in|sign ?in|oauth|sso|single sign-on|jwt|session tokens?|two[- ]factor|2fa)\b.*\b(add|build|implement|set ?up|flow|system)\b|\b(add|build|implement|set ?up)\b.*\b(log ?in|sign ?in|oauth|sso|jwt|2fa|authentication)\b/, "engineering-identity-access-engineer"],
  [/\b(audit|check|review|test)\b.*\bsecur(e|ity)\b|\bsecur(e|ity)\b.*\b(audit|check|review|test)\b/, "security-appsec-engineer"],
  [/\b(xss|csrf|sql injection|vulnerab\w+|secure (coding|my (app|site|code|login))|safe from (hack|attack|xss)\w*|security (hole|issue|review|bug)s?|owasp)\b/, "security-appsec-engineer"],
  [/\b(been hacked|got hacked|data breach|malware|ransomware)\b/, "security-incident-responder"],
  [/\b(phishing|scams?|scammers?)\b/, "security-threat-intelligence-analyst"],
  [/\b(pen(etration)? ?test\w*|ethical hack\w*|red team)\b/, "security-penetration-tester"],
  [/\b(leaked|exposed|rotate|hard-?coded) .*\b(key|secret|password|token|credential)s?\b/, "security-secrets-credential-engineer"],
  [/\b((review|critique|audit|look (at|over)|check) (my|this|the|our) (code|pull request|pr|repo\w*|app)|code review)\b/, "engineering-code-reviewer"],
  [/\b(unit tests?|write tests?|tests? for|test (suite|coverage|cases?)|playwright|cypress|jest|vitest|end[- ]to[- ]end)\b/, "testing-test-automation-engineer"],
  [/\b(accessib\w+|wcag|screen readers?|a11y|contrast ratio)\b/, "testing-accessibility-auditor"],
  [/\b(ios app|android app|mobile app|react native|flutter|swiftui|kotlin)\b/, "engineering-mobile-app-builder"],
  [/\b(rag\b|vector (database|store|search)|embeddings|chat(bot)? .*\b(my|our) (docs|documents|pdfs?|files)|questions? about my (pdfs?|docs|documents|files))\b/, "engineering-rag-pipeline-engineer", "engineering-ai-engineer"],
  [/\b((train|fine-?tune|build) (a|an|my|the) (llm|model|neural|ai|chatbot)|machine learning|deep learning|classif(y|ier)|tensorflow|pytorch)\b/, "engineering-ai-engineer"],
  [/\b((improve|write|better|fix|optimi[sz]e) (this|my|a|an|the) (system )?prompts?|prompt engineering)\b/, "engineering-prompt-engineer"],
  [/\bmcp (server|tool)s?\b/, "specialized-mcp-builder"],
  [/\b(arduino|esp32|raspberry pi pico|firmware|micro ?controller|stm32)\b/, "engineering-embedded-firmware-engineer"],
  [/\b(readme|documentation|api docs|user guide|changelog)\b/, "engineering-technical-writer"],
  [/\b(typeerror|syntaxerror|referenceerror|stack ?trace|segfault|(this|an|the) (error|exception)( message)?)\b/, "engineering-minimal-change-engineer"],
  [/\b(git (rebase|merge|history|conflict)|merge conflicts?|branching strategy)\b/, "engineering-git-workflow-master"],
  [/\b(internationali[sz]\w*|locali[sz]\w*|i18n|translate (the|my|this) (app|site|website|interface))\b/, "engineering-i18n-engineer"],
  [/\b(etl|data pipeline|airflow|dbt|spark|data warehouse)\b/, "engineering-data-engineer"],
  [/\b(charts?|graphs?|dashboards?|d3(\.js)?|data visuali[sz]ation|plot (this|the|my))\b/, "engineering-data-visualization-engineer", "support-analytics-reporter"],
  [/\b(prototype|mvp|proof of concept|hackathon)\b/, "engineering-rapid-prototyper"],
  [/\b(software architecture|system design|design patterns?|monolith)\b/, "engineering-software-architect"],
  [/\b(solidity|smart contracts?|erc-?(20|721|1155))\b/, "engineering-solidity-smart-contract-engineer"],
  [/\b(leaflet|mapbox|openlayers|geojson|web map|(interactive|make a) map|map of (my|our|the))\b/, "gis-web-gis-developer"],
  [/\b(arcgis|qgis|shapefiles?|geospatial|spatial analysis)\b/, "gis-analyst"],
  // Games
  [/\bunity( ?3d)?\b/, "unity-architect"],
  [/\bunreal\b/, "unreal-systems-engineer"],
  [/\bgodot\b/, "godot-gameplay-scripter"],
  [/\broblox\b/, "roblox-systems-scripter", "roblox-experience-designer"],
  [/\bblender\b/, "blender-addon-engineer"],
  [/\b(game (design|idea|mechanic|loop|balance)s?|board game|level design)\b/, "game-designer", "level-designer"],
  // Looks
  [/\b(logos?|brand (identity|guidelines?|colou?rs?|voice|name)|tone of voice|rebrand\w*|business cards?)\b/, "design-brand-guardian"],
  [/\b(photo(graph)?s? (of|for|prompt)|portrait|product shot|photoreal\w*|midjourney|dall-?e|stable diffusion|image prompts?)\b/, "design-image-prompt-engineer"],
  [/\b(playful|whims\w+|fun (animation|touch|detail)s?|easter eggs?|delight\w*|404 page)\b/, "design-whimsy-injector"],
  [/\b(infographics?|posters?|story ?boards?|visual stor(y|ies)|flyers?|social (post|story) (design|graphic))\b/, "design-visual-storyteller"],
  [/\b(look at|review|critique|check|analy[sz]e|feedback on|pros and cons (of|for)|what do you think of) (this|my|the|our) (web ?)?(site|page)\b|\b(site|page)\b.*\b(pros|improve|better|feedback)\b/, "design-ux-researcher"],
  [/\b(ux|user (research|interviews?|testing|flows?)|usability|wireframes?)\b/, "design-ux-researcher", "design-ux-architect"],
  [/\b(ui design|design system|colou?r palette|typography|mock-?ups?|app screens?)\b/, "design-ui-designer"],
  [/\b(divers(e|ity)|inclusive|representation) .*\b(image|picture|photo|people|visual|illustration)s?\b/, "design-inclusive-visuals-specialist"],
  // Products
  [/\b(product (roadmap|requirements|manager|strategy)|user stories|prd)\b/, "product-manager"],
  [/\b(prioriti[sz]e (the |my |our )?(backlog|features?|tasks?)|sprint planning)\b/, "product-sprint-prioritizer"],
  [/\b(market (trends?|research)|trends? in|competitor (analysis|research))\b/, "product-trend-researcher"],
  [/\b(customer feedback|survey (results|responses)|reviews? (say|analysis))\b/, "product-feedback-synthesizer"],
  [/\b(automat(e|ing) (my|our|a|this) (work\w*|process\w*|task)s?|zapier|n8n|workflow automation)\b/, "testing-workflow-optimizer", "specialized-workflow-architect"],
]

/** Broader subjects, for when nothing above is more to the point. */
const SUBJECTS: typeof ASKS = [
  [/\b(react|vue|svelte|solid ?js|angular|next\.?js|tailwind|css|html|front[- ]?end|dark mode|responsive|web ?(page|site)|landing page|(nav|side) ?bar|modal|button|settings page|component)s?\b/, "engineering-frontend-developer"],
  [/\b(build|make|create|design) (me |us )?(a|an|my|our) .*\b(online (shop|store)|shop|store|web ?app|game)\b/, "engineering-frontend-developer"],
  [/\b(bugs?|crash(es|ing|ed)?|debug\w*|not working|doesn'?t work|fix (the|this|my) (code|function|script|page|build|app))\b/, "engineering-minimal-change-engineer"],
  [/\b(explain|understand|walk me through|how does|what does) .*\b(code(base)?|file|function|module|repo(sitory)?|script)\b/, "engineering-codebase-onboarding-engineer"],
  [/\b(python|javascript|typescript|java|c\+\+|c#|golang|rust|php|ruby|bash|powershell)\b.*\b(script|program|function|tool|code)\b|\bwrite (me )?(a|some) (script|program|function|code|bot)\b/, "engineering-rapid-prototyper"],
  [/\b(bundle size|page speed|core web vitals|lighthouse score|load(ing)? (time|slow\w*|faster)|performance (issue|problem|test)s?|benchmark\w*|(build|run|load) faster)\b/, "testing-performance-benchmarker"],
  [/\b(excel|google sheets|spread ?sheets?|pivot tables?|vlookup|csv|analy[sz]e (this|the|my|these|our) (data|numbers|results|figures)|data analysis|kpis?)\b/, "support-analytics-reporter"],
  [/\b(power ?point|pptx?|slide ?(deck|show)|slides|presentation|word document|docx)\b/, "specialized-document-generator"],
  [/\b(is it legal|legally|comply with|compliance|regulations?|laws? (about|on|around|for|in))\b/, "support-legal-compliance-checker"],
  [/\b(router|vpn|dns|firewall|network (issue|setup|problem|switch)e?s?)\b/, "engineering-network-engineer"],
  [/\b(churn|customer (retention|success)|renewal rates?)\b/, "customer-success-manager"],
  [/\b(automat\w+|zap)\b/, "testing-workflow-optimizer"],
  [/\b(launch(ing)?|go(ing)? to market)\b/, "marketing-growth-hacker"],
  [/\b(node(\.?js)? (server|app)|memory leak|out of memory|express(\.js)?|django|flask|laravel|rails|spring boot)\b/, "engineering-backend-architect"],
]

const COMMON = new Set(
  "a about above add after again all also am an and any are as ask at back be because been before being best better between big both build but by can cant come could create days did different do does doing done dont each easy else even every explain few find first fix for from full get give go going good great had has have having he help her here him his how i idea ideas if im in into is it its just keep know last less let like list little long look lot made make many me mean more most much must my need new next nice no not now of off ok old on one only open or other our out over part people place please point put question quick read really right said same say see send set she should show simple simply small so some someone something start still such take talk tell than thank thanks that the their them then there these they thing things think this those three through time to today together told too try turn two under up us use used using very want was way we well went were what when where which while who whole why will with word words work working would write yes yet you your".split(" "),
)

/** A word without its common endings, so "taxes" meets "tax" and "designing" meets "design". */
export function stem(word: string) {
  let w = word
  if (w.length > 4 && w.endsWith("ies")) w = `${w.slice(0, -3)}y`
  else if (w.length > 4 && /(ss|sh|ch|x|z)es$/.test(w)) w = w.slice(0, -2)
  else if (w.length > 3 && w.endsWith("s") && !/(ss|us|is)$/.test(w)) w = w.slice(0, -1)
  if (w.length > 6 && w.endsWith("ing")) w = w.slice(0, -3)
  else if (w.length > 5 && w.endsWith("ed")) w = w.slice(0, -2)
  if (w.length > 4 && /([bdgklmnprt])\1$/.test(w)) w = w.slice(0, -1)
  return w.length > 4 && w.endsWith("e") ? w.slice(0, -1) : w
}

export const terms = (text: string) => (text.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}+#]*/gu) ?? []).filter((w) => (w.length > 2 || /^(ai|ui|ux|hr|pr|qa|c#|go|r)$/.test(w)) && !COMMON.has(w)).map(stem)

/**
 * ECC's agents go deep on one language or job. They're brought in only when that's what is asked,
 * and otherwise stay out of the way: each language, who reviews it, and who fixes it when it won't
 * build. The more particular ones come first ("Django" is Python too).
 */
const LANGUAGES: [RegExp, review: string, build?: string][] = [
  [/\bpytorch|\btorch\b|\bcuda\b/, "ecc-mle-reviewer", "ecc-pytorch-build-resolver"],
  [/\bdjango\b/, "ecc-django-reviewer", "ecc-django-build-resolver"],
  [/\bfast ?api\b/, "ecc-fastapi-reviewer"],
  [/\b(flutter|dart)\b/, "ecc-flutter-reviewer", "ecc-dart-build-resolver"],
  [/\b(gdscript|godot)\b/, "ecc-gdscript-reviewer"],
  [/\b(harmony ?os|ark(ts|ui))\b/, "ecc-harmonyos-app-resolver", "ecc-harmonyos-app-resolver"],
  [/\b(vue|nuxt)(\.?js)?\b/, "ecc-vue-reviewer"],
  [/\b(react|next\.?js|jsx|tsx)\b(?! native)/, "ecc-react-reviewer", "ecc-react-build-resolver"],
  [/\b(rust|cargo|borrow checker)\b/, "ecc-rust-reviewer", "ecc-rust-build-resolver"],
  [/\b(golang|go (code|program|module|function|service|build)|go\.mod)\b|\bin go\b(?! (to|for|with))/, "ecc-go-reviewer", "ecc-go-build-resolver"],
  [/\bkotlin\b/, "ecc-kotlin-reviewer", "ecc-kotlin-build-resolver"],
  [/\b(swift|swiftui|xcode)\b/, "ecc-swift-reviewer", "ecc-swift-build-resolver"],
  [/\bc\+\+|\bcpp\b|\bcmake\b/, "ecc-cpp-reviewer", "ecc-cpp-build-resolver"],
  [/\bc#|\bcsharp\b|\.net\b/, "ecc-csharp-reviewer"],
  [/\bf#|\bfsharp\b/, "ecc-fsharp-reviewer"],
  [/\b(ruby|rails)\b/, "ecc-ruby-reviewer"],
  [/\b(php|laravel)\b/, "ecc-php-reviewer"],
  [/\b(java|spring boot|quarkus|maven|gradle)\b/, "ecc-java-reviewer", "ecc-java-build-resolver"],
  [/\b(typescript|javascript|node\.?js)\b/, "ecc-typescript-reviewer", "ecc-build-error-resolver"],
  [/\bpython\b/, "ecc-python-reviewer"],
  [/\b(postgres(ql)?|sql)\b/, "ecc-database-reviewer"],
]
const REVIEWING = /\b(review|critique|audit|look (at|over)|check)\b.*\b(code|function|class|component|script|app|project|service|quer(y|ies)|schema|program|pull request|pr|file)s?\b/
const WONT_BUILD = /\b(won'?t|doesn'?t|does not|can'?t|not|fail(s|ed|ing)? to) (build|compil(e|ing)|link)\b|\b(build|compil(e|er|ation)|linker|type|borrow checker|gradle|cargo|cmake|xcode|migration) (error|fail(s|ed|ure|ing)?|issue|problem)s?\b/

/** Jobs of ECC's that nobody else in the roster has. */
const PARTICULAR: [RegExp, string][] = [
  [/\b(home ?lab|pi-?hole|home (network|server|vpn)|wireguard|vlans?\b.*\bhome|home\b.*\bvlans?)\b/, "ecc-homelab-architect"],
  [/\b(router|switch|firewall|cisco|juniper) config(uration)?s?\b/, "ecc-network-config-reviewer"],
  [/\b(dead|unused|duplicated?) code\b/, "ecc-refactor-cleaner"],
  [/\b(swallow(ed|ing|s)?|silent(ly)?)\b.*\b(error|exception)s?\b|\b(error|exception)s?\b.*\bswallow(ed|ing)?\b|\bfail(s|ing)? silently\b/, "ecc-silent-failure-hunter"],
  [/\b(rag|retrieval[- ]augmented)\b.*\b(pipeline|chatbot|chunk\w*|embedding\w*|retriev\w*)\b/, "ecc-rag-pipeline-reviewer"],
  [/\b(tdd|test[- ]driven|writ(e|ing) (the )?tests? first)\b/, "ecc-tdd-guide"],
  [/\bopen[- ]?sourc(e|ing) (my|this|the|our)\b/, "ecc-opensource-packager"],
]

/** Which of ECC's agents is asked for by its language or job, if any. */
function particular(text: string): string | undefined {
  const broken = WONT_BUILD.test(text)
  if (broken || REVIEWING.test(text))
    for (const [language, review, build] of LANGUAGES) if (language.test(text)) return broken ? build : review
  return PARTICULAR.find(([pattern]) => pattern.test(text))?.[1]
}

interface Entry {
  agent: AgentInfo
  weights: Map<string, number>
}

interface Library {
  entries: Entry[]
  bySlug: Map<string, AgentInfo>
  /** How telling a word is: rare ones say more. */
  telling: Map<string, number>
}

const libraries = new WeakMap<AgentInfo[], Library>()

function library(agents: AgentInfo[]): Library {
  const known = libraries.get(agents)
  if (known) return known
  const entries = agents.map((agent): Entry => {
    const weights = new Map<string, number>()
    const add = (text: string, w: number) => {
      for (const t of new Set(terms(text))) weights.set(t, Math.max(weights.get(t) ?? 0, w))
    }
    // What its brief is about, most characteristic first (scripts/agent-keywords.ts).
    agent.keywords?.forEach((k, i) => add(k, 1 - (0.6 * i) / agent.keywords!.length))
    add(agent.description, 1.4)
    add(agent.name, 3)
    return { agent, weights }
  })
  // ECC's aren't found by their words, so they don't count towards how common a word is.
  const byWords = entries.filter((e) => e.agent.division !== ECC)
  const counts = new Map<string, number>()
  for (const e of byWords) for (const t of e.weights.keys()) counts.set(t, (counts.get(t) ?? 0) + 1)
  const telling = new Map([...counts].map(([t, n]) => [t, Math.log(1 + (byWords.length - n + 0.5) / (n + 0.5))]))
  const made = { entries, bySlug: new Map(agents.map((a) => [a.slug, a])), telling }
  libraries.set(agents, made)
  return made
}

/** What asking for a language or job by name is worth, and an everyday phrase, beside matching words. */
const NAMED = 60
const ASKED = 30
const BROADLY = 20
const MOST_FOR_A_WORD = 9
/** Below this, nobody has been singled out. */
const CLEAR = 11.5
/** How far ahead of the pack a match made only of words has to be. */
const AHEAD = 1.12

/** Everyone who could take a request, best first. */
export function rankSpecialists(agents: AgentInfo[], request: string, area: Area): Match[] {
  const { entries, telling } = library(agents)
  const scope = SCOPES[area]
  const text = request.slice(0, 1_500).toLowerCase().replace(/’/g, "'")
  // Work on code only: a poster about Rust is still a poster.
  const named = area === "chat" || area === "code" || area === "cowork" ? particular(text) : undefined
  const works = (a: AgentInfo) => (a.division === ECC ? a.slug === named : !scope.divisions || scope.divisions.includes(a.division) || !!scope.also?.includes(a.slug))

  const asked = new Map<string, number>(named ? [[named, NAMED]] : [])
  for (const [table, worth] of [[ASKS, ASKED], [SUBJECTS, BROADLY]] as const)
    for (const [pattern, ...slugs] of table) if (pattern.test(text)) slugs.forEach((slug, i) => asked.set(slug, Math.max(asked.get(slug) ?? 0, worth * (1 - 0.15 * i))))

  const words = [...new Set(terms(text))].slice(0, 60)
  return entries
    .filter((e) => works(e.agent))
    .map(({ agent, weights }) => {
      let score = 0
      let matched = 0
      for (const w of words) {
        const weight = weights.get(w)
        if (!weight) continue
        matched++
        // No single word settles it: "booking" isn't about books.
        score += Math.min(MOST_FOR_A_WORD, weight * (telling.get(w) ?? 0))
      }
      // One word in common is chance; several about the same thing aren't.
      if (matched < 2) score *= 0.6
      return { agent, score: score + (asked.get(agent.slug) ?? 0) }
    })
    .filter((m) => m.score > 0)
    .sort((a, b) => b.score - a.score || a.agent.name.localeCompare(b.agent.name))
}

/** Short follow-ups ("make it shorter") stay with whoever is already on it. */
const FOLLOW_UP = 60

/**
 * The specialist for a request, or undefined when nobody clearly fits. `current` is whoever did
 * the last one: they keep a short follow-up that doesn't call for somebody else.
 */
export function pickSpecialist(agents: AgentInfo[], request: string, area: Area, current?: string): AgentInfo | undefined {
  const { bySlug } = library(agents)
  const [first, second] = rankSpecialists(agents, request, area)
  const asked = first && first.score >= BROADLY
  if (first && first.score >= CLEAR && (asked || !second || first.score >= second.score * AHEAD)) return first.agent
  const staying = current && request.trim().length <= FOLLOW_UP ? bySlug.get(current) : undefined
  return staying ?? bySlug.get(SCOPES[area].otherwise ?? "")
}

/** The order work goes in, by division: find out, plan, design, build, check, then tell people. */
const STAGE: Record<string, number> = { academic: 0, research: 0, product: 0, healthcare: 0, finance: 1, specialized: 1, "project-management": 1, design: 2, engineering: 3, "game-development": 3, gis: 3, "spatial-computing": 3, security: 4, testing: 4, [ECC]: 4, sales: 5, marketing: 5, "paid-media": 5, support: 5 }

/** Up to `most` people for a job, each bringing something the others don't, in the order they'd work. */
export function pickTeam(agents: AgentInfo[], task: string, most = 3): AgentInfo[] {
  const ranked = rankSpecialists(agents, task, "chat")
  const best = ranked[0]?.score ?? 0
  const team: AgentInfo[] = []
  for (const { agent, score } of ranked) {
    if (team.length >= most || score < Math.max(CLEAR * 0.75, best * 0.45)) break
    // Two from the same corner of a division mostly repeat each other.
    if (team.some((t) => t.division === agent.division && overlap(t, agent) > 0.3)) continue
    team.push(agent)
  }
  return team.sort((a, b) => (STAGE[a.division] ?? 1) - (STAGE[b.division] ?? 1))
}

function overlap(a: AgentInfo, b: AgentInfo) {
  const x = new Set(terms(a.description))
  const y = new Set(terms(b.description))
  const shared = [...x].filter((w) => y.has(w)).length
  return shared / Math.max(1, Math.min(x.size, y.size))
}

/** Room for a specialist's brief in the instructions, in characters. */
const BRIEF_CHARS = 7_000

/** Parts of a brief about reporting and growing, which matter less than how to do the work. */
const LESSER = /^#{1,3}\s.*\b(success metrics?|learning|memory|communication style|advanced capabilit|deliverable template|example|tooling|references?)\b/i

/** A brief short enough to go with every message: long code samples go first, then the lesser sections. */
export function condenseBrief(brief: string, max = BRIEF_CHARS) {
  let text = brief.trim()
  if (text.length > max) text = text.replace(/^(```+|~~~+)[^\n]*\n(?:(?!^\1)[^\n]*\n){6,}?\1[^\n]*$/gm, "(a code sample is left out here)")
  if (text.length > max) {
    const parts = text.split(/^(?=#{1,3}\s)/m)
    for (let i = parts.length - 1; i > 0 && parts.join("").length > max; i--) if (LESSER.test(parts[i])) parts.splice(i, 1)
    text = parts.join("")
  }
  return fitText(text.replace(/\n{3,}/g, "\n\n"), max)
}

/** A specialist's part of the instructions, for any area. */
export function specialistRules(agent: { name: string }, brief: string) {
  return `# Specialist
You're taking this on as the ${agent.name}, one of the project's specialists. Work with that expertise and judgement, using the parts of the brief below that help here. Don't introduce yourself or mention the brief. Where it asks for tools, files, memory or reports you don't have, do without them, and where it differs from the other sections, they come first.

<brief>
${condenseBrief(brief)}
</brief>`
}
