import assert from "node:assert/strict"
import { test } from "node:test"
import { toMarkdown } from "../netlify/shared/markdown.ts"
import { allowedUrl, githubFile, pageToMarkdown } from "../netlify/shared/read.ts"
import { parseRepo, readable, suggested } from "../src/lib/github.ts"

test("GitHub repo links in every common form", () => {
  assert.deepEqual(parseRepo("jonnybenson1986-cmyk/Personal-AI-"), { owner: "jonnybenson1986-cmyk", repo: "Personal-AI-" })
  assert.deepEqual(parseRepo("https://github.com/anomalyco/opencode/tree/v2/packages/app"), { owner: "anomalyco", repo: "opencode", ref: "v2", path: "packages/app" })
  assert.deepEqual(parseRepo("https://github.com/owner/repo.git"), { owner: "owner", repo: "repo", ref: undefined, path: undefined })
  assert.deepEqual(parseRepo("git@github.com:owner/repo.git"), { owner: "owner", repo: "repo" })
  assert.equal(parseRepo("not a repo"), undefined)
})

test("only readable source files are offered, READMEs pre-selected", () => {
  const files = [
    { path: "README.md", size: 2000 },
    { path: "src/app.ts", size: 4000 },
    { path: "node_modules/x/index.js", size: 10 },
    { path: "package-lock.json", size: 90000 },
    { path: "public/logo.png", size: 5000 },
    { path: "data/huge.json", size: 900000 },
    { path: "package.json", size: 800 },
  ]
  assert.deepEqual(files.filter(readable).map((f) => f.path), ["README.md", "src/app.ts", "package.json"])
  assert.deepEqual(suggested(files.filter(readable)), ["README.md", "package.json"])
})

test("the page reader only fetches public web addresses", () => {
  assert.equal(allowedUrl("example.com/a")?.href, "https://example.com/a")
  assert.ok(allowedUrl("http://news.bbc.co.uk"))
  for (const bad of ["http://localhost:3000", "http://127.0.0.1", "http://10.0.0.5/x", "http://[::1]/", "file:///etc/passwd", "http://router.local", "http://intranet", "https://user:pw@example.com", null])
    assert.equal(allowedUrl(bad), undefined, String(bad))
})

test("a page is reduced to what it says, as Markdown", () => {
  const page = pageToMarkdown(
    `<html><head><title>My &amp; Page</title><style>p{}</style></head><body><nav>Menu</nav><article><h1>Hello</h1><p>First&nbsp;para.</p><script>evil()</script><p>Second <b>bold</b>.</p></article><footer>©</footer></body></html>`,
  )
  assert.equal(page.title, "My & Page")
  assert.equal(page.text, "# Hello\n\nFirst para.\n\nSecond **bold**.")
})

const md = (html: string) => toMarkdown(html, new URL("https://site.example/docs/"))

test("code keeps its spacing and language, even when each line is in a block of its own", () => {
  assert.equal(md('<pre><code class="hljs language-python"><span>def</span> f(x):\n    if x &lt; 3:\n\n        return "a"\n</code></pre>'), '```python\ndef f(x):\n    if x < 3:\n\n        return "a"\n```')
  assert.equal(md('<div class="highlight"><pre class="lang-js"><div>a()</div><div>  b()</div></pre></div>'), "```js\na()\n  b()\n```")
  assert.equal(md("<pre>Use ``` here</pre>"), "~~~~\nUse ``` here\n~~~~")
  assert.equal(md("<p>Call <code>go()</code>, then <b> stop </b>now. <b></b><code> </code></p>"), "Call `go()`, then **stop** now.")
})

test("lists, tables, quotes and links come through whole", () => {
  assert.equal(md("<ul><li><p>One</p></li><li>Two<ol><li>In<li>Out</ol></li></ul><p>After</p>"), "- One\n- Two\n  1. In\n  2. Out\n\nAfter")
  assert.equal(md("<table><thead><tr><th>Name<th>Type</tr></thead><tbody><tr><td>a|b<br>c</td><td><code>str</code></td></tr></tbody></table>"), "| Name | Type |\n| --- | --- |\n| a\\|b c | `str` |")
  assert.equal(md("<blockquote><p>Careful: 3 < 5 &amp; &#8220;fine&#x201D;.</p></blockquote>"), "> Careful: 3 < 5 & “fine”.")
  assert.equal(md('<p>See <a href="../api?a=1&amp;b=2">the <b>API</b></a>, <a href="#top">top</a> or <a href="https://x.example/a_(b)">this</a>.</p>'), "See [the **API**](https://site.example/api?a=1&b=2), top or [this](https://x.example/a_%28b%29).")
  assert.equal(md('<a href="/card"><h3>Title</h3><p>What it is</p></a>'), "### [Title — What it is](https://site.example/card)")
  assert.equal(md('<h2>One<br>line</h2><nav>Menu</nav><script>if (a < b) x("</p>")</script><p title="a > b">Two<br>lines</p><!-- <p>no</p> -->'), "## One\nline\n\nTwo\nlines")
})

test("pages that link every other word keep their words, and GitHub pages are read from their files", () => {
  const wiki = pageToMarkdown(`<main><p>${Array.from({ length: 90 }, (_, i) => `<a href="/w/${i}">word${i}</a>`).join(" ")}</p></main>`, new URL("https://w.example"))
  assert.match(wiki.text, /^word0 word1 word2/)
  const file = (u: string) => githubFile(new URL(u))?.href
  assert.equal(file("https://github.com/honojs/hono"), "https://raw.githubusercontent.com/honojs/hono/HEAD/README.md")
  assert.equal(file("https://github.com/a/b/blob/main/src/x.ts"), "https://raw.githubusercontent.com/a/b/main/src/x.ts")
  for (const u of ["https://github.com/a/b/issues", "https://github.com/topics/ai", "https://example.com/a/b"]) assert.equal(file(u), undefined)
})

test("a page can't be written to make reading it slow", () => {
  const nasty = ["<a ".repeat(200_000), "<".repeat(400_000), "<pre>".repeat(60_000), '<a href="x">y'.repeat(40_000), '<a b="'.repeat(100_000), "<b> </b>".repeat(60_000), "<ul><li>".repeat(20_000), `<table>${"<tr><td>a".repeat(30_000)}`, "&#1".repeat(100_000), `<p>${" \n".repeat(200_000)}`]
  const started = Date.now()
  for (const n of nasty) md(n)
  assert.ok(Date.now() - started < 3_000, `took ${Date.now() - started} ms`)
})
