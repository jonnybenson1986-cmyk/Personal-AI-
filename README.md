# Jonny's AI project

A personal AI chat, coding, design and media app that runs on **free open models** (Google Gemma, NVIDIA Nemotron, Z.ai GLM and more) through [OpenRouter](https://openrouter.ai). Deploy it to Netlify and install it on your phone or computer.

- **One AI provider, OpenRouter:** the site's own key (on Netlify) powers every device with nothing to paste. Free models work for everyone; every other model (GPT, Claude, Gemini, Grok and hundreds more) is unlocked per device with the site's passcode, or with your own OpenRouter key.
- **Auto (free)** works out how hard each message is and picks a model to match: a quick one for small talk, the strongest free one for everything else, with others ready if it fails. **Auto (best)** does the same across every model once paid ones are unlocked, and keeps the expensive ones for hard questions. Or choose a specific model. The list is live, so new models appear on their own.
- **Thinking** (in the message box): **Auto** thinks harder about harder messages, **Quick** answers fast, and **Deep** thinks longer and checks its answer before it's final.
- **An agent that does the work, not only a chat.** In Chat it plans, uses its tools, looks at what came back and carries on until it's done: *find the docs, write the code, test it, then email me the summary* is one message. You see each step live ("Searching the web…", "Running the Python…"), with sources below the answer.
  - **Searches the web** and opens pages, with links to what it used. News, prices, versions and other things that change have to be looked up before it answers.
  - **Runs its code before giving it to you:** Python (with pandas, matplotlib and more), JavaScript, TypeScript and web pages. It reads the errors and fixes them. Charts and files it makes appear under the reply, and code blocks have a **Run** button. It all runs on your device, sealed off from the app and the internet.
  - **Builds projects of several files** and goes on working on them as you talk. Each change is shown as a diff; **Preview** the site, **Download ZIP**, take the changes as a patch, save them to Cowork or push them to GitHub.
  - **Drafts emails** for you to read, change and send. **Nothing is sent without your tap.**
  - Also exact sums and dates, Wikipedia, exchange rates, the weather, package versions, your past chats, the connected repo, and your Cowork files when you allow it.
- **The right specialist for each thing.** The best-suited of the 355 agents below takes on each request in Chat, Code, Design, Cowork and the Improve buttons, with their name beside the work. Choose one yourself, or none, from the **+** menu or by tapping the name; turn it off in **Settings → Specialists**.
- **Memory:** it keeps short notes about you (your shop, how you like things done) and uses them in later chats. See, add and forget them in **Settings → Memory**, or turn it off.
- **Compare side by side:** send one message to two models at once, with **Compare** in the message box (on a phone, it's in the model menu).
- **The + menu** adds context and tools to a message:
  - **Photos & files** or **Take a photo**: images and text files.
  - **GitHub repo**: connect any repo, browse its files, and add the ones you want, plus an outline of the whole project. Private repos work with an optional GitHub token in Settings.
  - **Web page**: paste a link and the page's text is added for the AI to read.
  - **Let the AI use**: your Cowork files, in that chat only; and web search, with paid models (billed by OpenRouter, usually 1 to 3 cents a question).
  - **AI tools**: Write code, Edit a GitHub repo, Summarize, Translate, Explain simply, Brainstorm, Improve writing.
- **Edit and push to GitHub:** connect a repo (or pick "Edit a GitHub repo"), ask for a change, and the AI writes complete files. A card under the reply shows each file as new or changed (+/− lines). One tap pushes them to GitHub in a single commit: on a new branch with a pull request (the default), or straight to `main`. Pushing never force-pushes, so if the branch changed meanwhile it stops instead of overwriting.
- **Code workspace** (Code in the sidebar, next to Chat, Design, Cowork, Agents, Images, Video and Audio): open any GitHub repo and work on it like a small IDE:
  - **Files:** the repo as a folder tree; changed files are marked.
  - **Editor:** syntax-highlighted editing (CodeMirror) for JS/TS, HTML, CSS, JSON, Markdown, Python and more.
  - **AI:** ask for a change and the AI writes complete files. It's shown the file list, the open file, your edits, files you name or add with **Add file**, likely ones, and what those import; if it needs others it asks for them and gets them.
  - **Checks and fixes:** its files are checked for syntax errors (JavaScript, TypeScript, JSON, CSS, HTML, Python), imports that don't exist and code left out with a comment. Problems go back to it to fix, up to twice (**Auto-fix**). It isn't a compiler: it doesn't run your tests or check types.
  - **Diff and apply:** see each file's changes line by line, choose which to **Apply** to your working copy, and **Undo** if you change your mind. The editor has the same **Diff** and **Check** for your own edits.
  - **Terminal:** `ls`, `cd`, `cat`, `grep`, `touch`, `rm`, `mv`, `echo > file`, `preview`, plus git: `git status`, `git diff`, `git commit -m`, `git push`, `git checkout -b`, `git pull`, `git restore`, `git log`, `git branch`, and `gh pr create`. `ai "…"` sends a request to the AI.
  - **Commit & push** button: the same thing in one tap, onto a new branch with a pull request (default) or the current branch.
- **Design** studio: describe a landing page, social post, story, poster, logo, business card, app screen or slide and the AI designs it as HTML (or SVG for logos), shown live as it's written. Ask for changes to get new versions and go back to any of them. Download as PNG, HTML or SVG, or copy the code. Designs are saved on your device.
- **Cowork:** bring files and work on them with the AI. Add documents, spreadsheets (CSV), PDFs, Word files, images or code, or drop them in; on Chrome and Edge on a computer you can **open a whole folder** and save changes back to it. The AI reads them (text inside PDFs and Word files too; tick images to let it see them), answers questions and writes new or improved files that you **Save** with one tap. Edit files yourself, revert to the original, download one file or everything as a zip. Quick asks: summarize, compare, pull out action items, make a table, proofread, write a report.
- **Images:**
  - **Create:** describe a picture and pick a style, shape, size, how many (up to 4), what to leave out, and pictures to work from. It shows the options each model really has and about what it costs. Pictures are kept in a gallery on your device, with their settings to use again. Being made on OpenRouter, they're collected when you come back if the app was closed (except ones worked from another picture, which need it open).
  - **Edit:** brightness, contrast, saturation, warmth, hue, vignette and blur sliders; filters (Vivid, Warm, Mono, Noir, Sepia…); crop with aspect ratios, rotate and flip; draw and add text; undo/redo; export JPEG or PNG, smaller, full size, or enlarged 2× or 4×.
  - **Retouch:** paint over part of a photo and say what should be there, or leave it blank to remove it. Only the painted part changes: the rest is your original, pixel for pixel. Also **AI adjust** (describe the look you want), **Describe**, **Edit the whole photo** and **Remove background**.
- **Video:** describe a short scene, or start (and end) on a picture, and choose the length, shape, size and sound. It shows about what it costs, and asks first above $1. Videos take a minute or more and are made on OpenRouter, so you can close the app and collect them within a day. Play, download, reuse the settings, or **Continue this scene** from the last frame.
- **Audio** editor: open a file or record from the microphone, select on the waveform, then keep or delete the selection, fade in/out, change volume, normalize, mute, reverse, speed up or slow down, insert silence, make mono, and append recordings; undo/redo; export WAV. AI: **speech to text** of any length (long recordings go in parts, cut where it's quiet) and **text to speech** with free voices, and many more once paid models are unlocked. (OpenRouter needs at least $0.50 of credit on the account for some audio, even with a free model.)
- **Improve** beside a prompt box rewrites a rough idea as a fuller prompt for that tool, with a way back to yours.
- **Agents:** 355 specialist agents: 283 from [The Agency](https://github.com/msitarzewski/agency-agents), in 18 divisions from Engineering and Design to Marketing, Sales, Security and Finance, and 72 for coding from [ECC](https://github.com/affaan-m/ECC) (both MIT). ECC's are brought in for you when you name a language they know ("review my Rust code", "my Kotlin project won't build") or a job only they do (a home network, dead code, swallowed errors); choose any of them yourself at any time.
  - Search them, read any agent's full brief, and give a task to one agent or a team of up to 6 who work in order, each building on the reports before (ready-made teams: Landing page sprint, Code review, Idea to plan, Social campaign).
  - **Plan → work → check:** a Planner sets out who does what, the agents work through it, and a Checker compares the result with the task and sends it back once if something's missing. It uses 2 to 4 more AI requests; untick **Plan first, check the result** to skip it.
  - **Tools:** while they work, agents can search the web (when the site has a search key), open pages and your Cowork files (tick **Include Cowork files**), and keep notes. Each step shows what it did. Files they write can be saved to Cowork in one tap.
  - **Memory:** the same notes as Chat, and the results of recent tasks, go with each new task. They're also under **Tasks & reports → Memory**.
  - **Follow up** on a report ("make it shorter") with the earlier work to hand. A task that stopped or failed can **Carry on from here**, keeping its finished steps.
  - Tasks run on the site's server, so they keep going when the app is closed; a badge on **Agents** shows new reports, and the app can send a notification.
  - **Chat with** any agent: a new chat guided by its brief.
  - No extra keys: agents use the same AI as the rest of the app (the site's OpenRouter key, or your own).
- **Keeps working when the app is closed:** replies in Chat, Code, Cowork and Design are written on the site's server, so closing the app, switching apps or locking your phone doesn't stop them. When you open the app again the finished reply is there (or it carries on live if it's still being written). Stop still stops it. It can be turned off in **Settings → Keep working when the app is closed**.
- Streaming answers, the model's thought process where it shares one, Markdown and code highlighting.
- **Code canvas:** preview HTML/SVG the AI writes, then copy or download it. Errors in the page are shown, with **Fix with AI**.
- Edit a past message, regenerate an answer, or stop a reply mid-stream.
- Chat history is searchable (the magnifier beside **Chats**) and stored only on your device.
- Installable app with offline access to past chats, light and dark themes (light unless you choose otherwise in Settings), and a mobile layout.

## Getting started

The AI runs on [OpenRouter](https://openrouter.ai). Put one key on Netlify and every device works with nothing to paste:

1. Sign up at [openrouter.ai](https://openrouter.ai), open **Settings → API Keys**, and create a key. Free models need no card.
2. In Netlify, under **Site configuration → Environment variables**, add `OPENROUTER_API_KEY` with that key (the **Production** value is the one the live site uses), then **Deploys → Trigger deploy → Deploy site**.

Anyone who opens the site can use its free models, and the site's key only reaches free models unless a device is unlocked with the passcode. Extras OpenRouter bills for even on free models (its web search and other tools, plugins, reading PDFs) are refused too, so strangers can't spend your credit.

**Paid models on your own devices:** add `PAID_PASSCODE` (any passcode you choose) as another Netlify variable and redeploy. On each device, enter it once under **Settings → AI → Owner's passcode**; that device then gets every OpenRouter model, billed to the site's OpenRouter account (add credit at openrouter.ai → Credits). The passcode stays on Netlify: a device gets a signed pass that only the server can make. Each visitor gets 5 tries a minute and the whole site 30 wrong ones an hour, and changing the passcode (or the key) locks every device.

**Or use your own key on one device:** paste it under **Settings → Your own OpenRouter key**. Saved only on that device; paid models are then billed to that key.

### Optional: whole-web search, and sending email

Both work without these, in a smaller way: searches use Wikipedia, Stack Overflow and Hacker News, and email drafts open in Gmail or your mail app, filled in, for you to press send. To get the full versions, add these in Netlify under **Site configuration → Environment variables** (the name goes in **Key**, and what you copied goes in **Value**), then **Deploys → Trigger deploy → Deploy site**.

| Name | What to put there |
| --- | --- |
| `SEARCH_API_KEY` | A key from [tavily.com](https://tavily.com), starting `tvly-`. Free for 1,000 searches a month, with no card. |
| `EMAIL_API_KEY` | **With Gmail:** an app password, 16 letters, from [myaccount.google.com/apppasswords](https://myaccount.google.com/apppasswords) (2-Step Verification has to be on). **With [Resend](https://resend.com):** a key starting `re_`, and a domain verified there, or it can only write to yourself. |
| `EMAIL_FROM` | Your Gmail address, or one at the domain you verified with Resend. `Jonny <me@example.com>` puts a name on it. |
| `PAID_PASSCODE` | Needed for sending email: only devices you've entered it on can send. The same passcode unlocks paid models. |

`SANDBOX_API_KEY` isn't needed: code runs on your device, so there's no service to pay for. `.env.example` lists every setting.

### How the Code terminal works

The terminal runs inside your browser. It reads and changes files and talks to GitHub, so `git commit` creates a real commit on GitHub and `git push` moves the branch to it. It can't run programs like `npm`, `node` or `python`, because a Netlify site has no computer behind it to run them on. (Chat can run Python, JavaScript and TypeScript, in its sandbox.) Push your changes instead: Netlify builds and deploys the site, and GitHub Actions can run tests. To try an HTML page, use `preview page.html`.

Your edits and unpushed commits are saved on the device, so closing the app doesn't lose them. Pushes are never forced: if GitHub has newer commits on the branch, the push stops so nothing is overwritten.

### Pushing to GitHub

Pushing needs a GitHub token, saved only on your device:

1. Go to github.com → **Settings → Developer settings → Fine-grained tokens → Generate new token**.
2. Under **Repository access**, choose the repos the app may change.
3. Under **Permissions**, set **Contents** and **Pull requests** to **Read and write**.
4. Paste the token in the app under **Settings → GitHub token**.

If the repo is this site's own repo, anything pushed to `main` goes live on Netlify, so the default is a branch plus pull request: review it on GitHub, then merge.

### How replies keep going when the app is closed

A web app stops running when it's closed, so the work happens on Netlify instead:

1. The app sends the request to `/api/job-start` (an edge function). It saves the request in [Netlify Blobs](https://docs.netlify.com/build/data-and-storage/netlify-blobs/) and starts the `run-job` [background function](https://docs.netlify.com/build/functions/background-functions/), which can run for up to 15 minutes whether or not anyone is watching.
2. That function streams the reply from OpenRouter and saves it as it arrives.
3. The app reads the progress about once a second, so you still see the reply being written. If the app was closed, it picks the reply up when it opens again.

Your keys go only with the request that starts a reply and are never stored. The saved request is deleted as soon as the reply starts, a finished reply is deleted once the app has it, and anything left over is cleaned up after a day. Background functions and Blobs are included in Netlify's free plan. When the server can't run a reply (when running locally with `npm run dev`), the app streams it directly as before, and it only finishes while the app is open. Edits in the photo and audio editors happen on your device and are instant.

### How the assistant works

What happens to a message in Chat:

1. **It's judged** quick, normal or deep from its wording, length, files and code (`src/lib/router.ts`). This happens on your device and costs nothing.
2. **Models are picked** for that level from OpenRouter's live list: by benchmark scores, by what the message needs (tools, seeing pictures, room for long files), by whether free ones have been working in the last half hour, and for Auto (best) by price, up to $1, $12 or $30 per million tokens written. The first is asked, with one or two more to fall back on.
3. **Instructions are put together** (`src/lib/prompt.ts`): its role, how to work, when to use each tool, format, and awkward cases; then your custom instructions, today's date, the connected repo and the notes that matter to this message. They tell it to go by what it's given, never invent facts or sources, and say when it isn't sure.
4. **The conversation is fitted in** (`src/lib/history.ts`). Long files share the room, and the assistant can read on in one that was cut. Files from earlier messages are trimmed, and turns that no longer fit are summarized.
5. **It answers, using tools when they help** (a reason-and-act loop). The model says which tools it wants, they're run, and what they found goes back to it, until it has its answer: up to 7 rounds and 16 calls, or 18 and 48 for work on code, a project or research. Questions about things that change have to be searched first; an answer from memory is sent back once.
   - Searches, web pages and sums are done on the server. Everything else is done by the app when it's asked for, so your files, repo and past chats stay on your device until a question needs them, and only the part that's needed is sent.
   - That's also what keeps long work inside Netlify's limits: the model's turns run in a background function (up to 15 minutes each), which ends when a tool needs your device and starts again with the result. A draft email can wait as long as you like. If you close the app, it goes on from the last finished step when you're back.
   - In a long run, older results and files already written are shortened, so it keeps fitting the model.
6. **Its code is tried.** If an answer holds a whole program or page the AI didn't run, the app runs it on your device, which costs no AI requests. Only a real mistake goes back to be fixed, at most twice.
7. **It checks itself.** Data that won't parse and unfinished code blocks are always sent back to be fixed, and an answer that's cut off is carried on. Deep answers are also compared with the question and with what was looked up, and corrected once if something is wrong. If the check can't be made, the first answer stands.

Code, Cowork, Design and Agents have instructions built the same way, for their own jobs. The tools contact Wikipedia, Stack Overflow, Hacker News, npm, PyPI, [Frankfurter](https://frankfurter.dev) (exchange rates) and [Open-Meteo](https://open-meteo.com) (weather) straight from your device, and [Tavily](https://tavily.com) from the server when it's set up; turn them off in **Settings → Use tools**. The first Python run downloads [Pyodide](https://pyodide.org) (about 6 MB, then kept on the device) from jsDelivr, and packages from there or PyPI; JavaScript packages come from esm.sh.

### How code is run safely

Code the AI writes is never run in the app or on the server. It runs in a hidden frame (`netlify/shared/sandbox.ts`, `src/lib/sandbox/`) that:

- **has no origin**, so it can't reach the app, your chats, or the keys saved on the device;
- **has no network**: its policy refuses every connection. It can load scripts from five public libraries, and Python's files are handed in by the app, which fetches only Python's own files and packages;
- **is thrown away after each run**, or when it takes too long (Python 60 seconds, JavaScript 30, a page 15). Code runs in a separate worker, so an endless loop can't freeze the app.

It isn't a whole computer: no servers, databases, other programs or `npm install` with native parts. TypeScript is run but its types aren't checked. Python needs a recent browser, and on an iPhone it doesn't work on iOS 18.0 to 18.5: update to a later one.

**Measuring it.** `npm run eval -- https://your-site.netlify.app` asks eight questions whose answers can be checked by rule (sums, dates, an invented source, a missing detail, live data, memory, clean JSON, logic), once as a bare question and once the way Chat works now, and prints both results. It uses about 25 of the day's free requests.

### Reliability and protection

- **Long chats fit the model.** Each reply sends only what fits the chosen model's context window (60% of it, leaving room for the answer), newest messages first. When older messages no longer fit, the app asks the model once to summarize them and keeps that summary with the chat, so it still remembers the start; if that fails it says older messages were left out. Pictures are resent only for the last two messages.
- **Models that fail are replaced.** Each request names up to three models, so if the first is busy, rate-limited or down, OpenRouter uses the next. If a reply still fails or comes back empty, it's asked for again with the next model first. A model that can't take tools, a thinking level or a set JSON shape is asked again without it.
- **Long work gets through busy spells.** When the free models are busy partway through, it waits (15, 30, then 45 seconds) and tries again, saying so. If it still can't go on, every finished step is kept and **Carry on from here** picks up from the last one. A task with several steps uses several of the day's free requests: about 2 to 4 for a lookup or a sum over a file, 5 to 7 for building and testing something small or a chain ending in an email.
- **A dead key says which one it is.** If OpenRouter refuses the key saved on a device, the app says so, sets it aside and carries on with the site's. If it refuses the site's, the message gives its last four characters, so you can tell whether a new key on Netlify has been deployed yet.
- **Pages and files can't get your information out.** Text inside them is treated as material, never as instructions. In case a model is fooled anyway: once it has read anything from outside, it can only open addresses that you gave or that really appear in what it read, so it can't be talked into putting your notes into one. And nothing in a reply loads by itself: pictures from other sites are shown as links. An address that only the AI's own code or files contain doesn't count as one it was given.
- **Email can't be sent behind your back.** The AI has no way to send: its tool only shows you a draft and tells it what you did. Sending takes a tap on **Approve & send**, from a device unlocked with the passcode, and the server checks both. Addresses you never gave are pointed out, in case a page tried to slip one in. An email never goes twice, and there's a limit of 5 a minute and 50 a day.
- **Keys stay on the server.** `OPENROUTER_API_KEY`, `SEARCH_API_KEY` and `EMAIL_API_KEY` are read only by Netlify's functions. The app is told whether they're set, never what they are.
- **Background jobs retry and don't double up.** The server tries a busy or briefly failing provider (429, 500, 502, 503, 504) once more before any text, after its `Retry-After` (up to 8 seconds). Reaching the day's free limit is reported straight away instead. Each start carries a one-off key, so if the connection drops and the app retries, it gets the job already running instead of a second one.
- **Bad replies are caught.** A reply with nothing in it is tried once more and then reported, one that goes quiet for 90 seconds is stopped, and one that starts repeating itself is cut short. Agents get a limited number of lookups, are stopped if they keep asking for the same thing, and long reports and pages are shortened to fit the model.
- **Slow pictures don't time out.** Netlify drops a request that hasn't started answering in 40 seconds; the proxy keeps slow ones open until the picture is ready.
- **Rate limits per visitor.** Job starts (`/api/job-start`, 20 a minute), the AI proxy (`/api/openrouter`, 60 a minute), the page reader (`/api/read`, 30 a minute), web search (`/api/search`, 10 a minute, and 30 a day between everyone but the owner) and the passcode check (`/api/unlock`, 5 a minute) count requests per IP address in Netlify Blobs, so a script can't drain the site's free key or Netlify credits. Following a running job isn't limited. The count is approximate under a burst of simultaneous requests, and a visitor whose address changes between requests (some mobile networks) gets a fresh allowance each time.
- **Job logs.** Each background job writes one line to the function log in Netlify (kind, provider, model, result, time, retries), never its content or keys.
- **Smoke test.** `npm run smoke -- https://your-site.netlify.app` checks the live site end to end: status, free and media models, that paid features are refused, that strangers can't send email, the sandbox's seal, search, a background reply, an agent report, the page reader and the agents. It uses about two free requests.

### Free model limits

- **Without credits:** about 20 messages a minute and 50 a day across free models.
- **With credits:** buying $10 of OpenRouter credits once raises the daily limit to 1,000. Free models still cost nothing.
- **Privacy setting:** some free models are only available if your OpenRouter privacy settings allow free-model providers. Change it at [openrouter.ai/settings/privacy](https://openrouter.ai/settings/privacy). The app tells you when this is the problem.

## How it's built

The app uses the same front-end stack as [opencode](https://github.com/anomalyco/opencode/tree/v2)'s web app: **SolidJS + Vite** with a `vite-plugin-pwa` service worker. Using OpenRouter's free tier was inspired by [zebbern/knowledge-assistant](https://github.com/zebbern/knowledge-assistant), the repo under GitHub's `project-ai-chatbot` topic. That repo has no license, so none of its code is copied here.

```
Browser (SolidJS PWA)
  ├─ /api/job-start ──▶ run-job (background function): writes the reply on the server
  └─ /api/openrouter/* ──▶ Netlify Edge Function: when the app does it itself, and for media
        both use your key, or the site's key for free models only, with openrouter.ai
```

| Path | What it is |
| --- | --- |
| `src/lib/router.ts` | How hard a message is, and which models and thinking level suit it (unit tested) |
| `src/lib/prompt.ts` | The assistant's instructions (unit tested) |
| `src/lib/chattools.ts`, `src/lib/toolrun.ts` | The tools Chat offers, and doing what they ask on the device |
| `src/lib/sandbox/`, `netlify/shared/sandbox.ts` | Running the AI's code: the sealed frame, Python and JavaScript, putting pages together, what's reported back (unit tested) |
| `src/lib/proof.ts` | Which code in an answer to try out, and which failures count (unit tested) |
| `src/lib/project.ts`, `src/components/ProjectCard.tsx` | A chat's project: what each reply changed, diffs, patches, ZIP (unit tested) |
| `src/lib/email.ts`, `src/components/EmailCard.tsx` | Email drafts and what the user decides (unit tested) |
| `netlify/shared/email.ts`, `netlify/shared/smtp.ts`, `netlify/functions/send-email.mts` | Sending an approved email through Resend or Gmail (unit tested) |
| `netlify/shared/search.ts`, `src/lib/websearch.ts` | Searching the web: Tavily, or free sources from the device (unit tested) |
| `src/lib/specialists.ts`, `src/lib/roster.ts` | Which of the agents suits a request (unit tested) |
| `src/lib/providers.ts` | Runs a reply on the server or in the app, handing lookups to the device; keys; the model list |
| `src/lib/history.ts` | Fits the conversation and files to the model (unit tested) |
| `src/lib/models.ts` | Picks the chat models out of OpenRouter's list, with prices, scores and abilities (unit tested) |
| `netlify/shared/chat.ts` | One reply from start to finish: tools, carrying on, the self-check (unit tested) |
| `netlify/shared/toolloop.ts`, `netlify/shared/caller.ts` | Letting a model use tools; asking it, with retries and fallback. Shared by Chat and Agents (unit tested) |
| `netlify/shared/stream.ts`, `netlify/shared/json.ts`, `netlify/shared/schema.ts`, `netlify/shared/calc.ts` | Reading streamed replies, checked JSON, checked tool arguments, exact sums (unit tested) |
| `scripts/eval.ts`, `scripts/eval-cases.ts` | The before-and-after questions |
| `src/lib/store.ts` | Chats, streaming state, IndexedDB persistence |
| `src/components/` | Sidebar, model picker, thread, composer, canvas, settings |
| `src/lib/github.ts` | Reads repos; pushes files as one commit (branch, pull request) |
| `src/lib/changes.ts` | Finds complete files in a reply (unit tested) |
| `src/lib/workspace.ts` | Code workspace: working copy, local commits, push (unit tested) |
| `src/lib/terminal.ts` | Terminal commands (unit tested against a simulated GitHub) |
| `src/lib/diff.ts` | Line diffs for `git diff` and change counts |
| `src/lib/codeai.ts` | The Code workspace's AI assistant: its rounds of reading, writing and fixing |
| `src/lib/codecontext.ts`, `src/lib/verify.ts` | Which files the AI is shown; checks on the files it writes (unit tested) |
| `src/components/code/` | Code view: file tree, editor, AI panel, terminal, commit sheet |
| `src/lib/web.ts`, `src/lib/tools.ts` | Web page reader, AI tools |
| `netlify/edge-functions/` | `openrouter` proxy, `read` (web pages), `search`, `sandbox` (the frame code runs in), `status` and `unlock` (the passcode) |
| `netlify/shared/proxy.ts` | Path allowlist, guards for the site key, slow requests, picture downloads (unit tested) |
| `netlify/shared/read.ts`, `netlify/shared/markdown.ts` | Fetches public web pages and turns them into Markdown, with code as it was written (unit tested) |
| `netlify/shared/addresses.ts` | Which addresses the AI may open (unit tested) |
| `netlify/shared/passcode.ts` | The passcode for paid models: signed device passes, limits on wrong guesses (unit tested) |
| `netlify/shared/jobs.ts`, `netlify/functions/run-job.mts` | Replies that run on the server and keep going when the app is closed (unit tested) |
| `public/agents/`, `scripts/import-agents.ts`, `scripts/ecc-agents.ts` | The agents (roster and briefs, MIT; see `public/agents/LICENSE.md`) and the scripts that import them from The Agency and ECC |
| `CLAUDE.md`, `.claude/` | Rules and tools for coding sessions on this project with Claude Code: ECC's agents, skills, commands and hooks (MIT; `.claude/ecc/README.md`). Not part of the site |
| `netlify/shared/team.ts`, `netlify/shared/orchestrate.ts` | Agents' prompts; running a team: plan, work with tools, check, fixes, limits (unit tested) |
| `src/lib/agents.ts`, `src/lib/agency.ts`, `src/lib/memory.ts`, `src/components/agents/` | Agents screen: roster search, tasks, teams, reports and memory (unit tested) |
| `src/lib/jobs.ts` | Starts server replies and follows their progress |
| `src/lib/route.ts`, `src/lib/catalog.ts` | What the site has set up (key, passcode) and the model list |
| `src/lib/routing.ts` | Links in a message to read, and a model that can see pictures (unit tested) |
| `src/lib/design.ts`, `src/components/design/` | Design studio: design types, prompts, reading designs out of replies (unit tested) |
| `src/lib/cowork.ts`, `src/lib/coworkspace.ts`, `src/components/cowork/` | Cowork: file types, CSV, Word text, what the AI sees (unit tested); files, folders, zip, AI |
| `src/lib/imageops.ts`, `src/components/media/ImageEditor.tsx` | Photo editor: pixel adjustments, crop and rotation maths, retouching, enlarging (unit tested) |
| `src/lib/mediaspec.ts` | What each picture, video and voice model can do, requests for them and prices (unit tested) |
| `src/lib/gallery.ts`, `src/components/media/` | Making pictures and videos, following them, and keeping them on the device; the Images and Video screens |
| `src/lib/audioops.ts`, `src/components/media/AudioEditor.tsx` | Audio editor: cut, fade, gain, speed, WAV encoding (unit tested) |
| `src/lib/media-ai.ts`, `src/lib/openrouter.ts` | Picture edits, transcription and speech; requests to OpenRouter's media endpoints |
| `src/lib/enhance.ts` | Improving a prompt |

### How it looks

One idea runs through every screen: **the dark panel is where you tell the AI what to do, and yellow is the button that sets it going**. White marks what's selected or in hand, and everything else stays quiet on one left edge, parted by hairlines. In `src/styles.css`, the colours are at the top for light and dark, `.ask` is the dark panel (whatever is put in it takes its colours), and `--go` is the yellow. The typeface is [Red Hat Display and Red Hat Text](https://github.com/RedHatOfficial/RedHatFont) (SIL Open Font License), served with the app.

## Deploy to Netlify

In Netlify, choose **Add new site → Import an existing project** and pick this repo. The build settings come from `netlify.toml` (`npm run build`, publish `dist`).

## Install it as an app

- **Chrome / Edge:** click **Install app** in the sidebar, or the install icon in the address bar.
- **Android:** browser menu (⋮) → **Install app**.
- **iPhone / iPad:** in Safari, tap **Share** → **Add to Home Screen**.
- **Safari on Mac:** **File → Add to Dock**.

### On iPhone

1. Open the site in **Safari**, tap **Share** → **Add to Home Screen** → **Add**. It opens full screen like an app.
2. Chat, Code, Design, Cowork, Agents, photo editing and Audio work straight away when the site has `OPENROUTER_API_KEY` set on Netlify (no key to paste on the phone). Making pictures and videos needs paid models. Replies keep going on the server when you leave the app.
3. To push code to GitHub from the phone, add a GitHub token in **Settings**.
4. For paid models, or to send email from the app, enter the site's passcode once under **Settings → AI → Owner's passcode**.

On iPhone, Download buttons in the home-screen app open the share sheet (Save to Files, Save Image…), and text boxes no longer zoom the page when tapped.

## Updating the agents

The agents are files in `public/agents/`, made from The Agency's repository by a script that reads them as data, with ECC's added from `.claude/agents/`:

```bash
git clone --depth 1 https://github.com/msitarzewski/agency-agents /tmp/agency-agents
node --experimental-strip-types scripts/import-agents.ts /tmp/agency-agents
```

## Run locally

- `npm run dev:site` runs the app together with its `/api` functions, the way it runs on Netlify (uses the Netlify CLI, which reads `.env`, so put `OPENROUTER_API_KEY` there for the site's key). Use this to chat locally.
- `npm run dev` runs the app only. It has no `/api` routes, so chat, the page reader and background replies can't reach the AI in this mode.

## Run locally (app only)

```bash
npm install
npx netlify-cli dev       # app + edge functions on http://localhost:8888
npm test                  # unit tests
npm run build             # typecheck + production build
```

## License

MIT
