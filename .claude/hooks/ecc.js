#!/usr/bin/env node
// Starts one of ECC's hooks with the copy of ECC in this folder. .claude/settings.json calls it as:
//
//   run <script>                                   a hook that decides for itself when to work
//   run <id> <script> <profiles>                   a hook that can be switched off by its id
//   lifecycle <id> <script> <profiles> <ms>        when a reply or a session ends
//   after sync|async                               after a tool
//
// <script> is a file in .claude/scripts/hooks, without .js. ECC's own installer writes the
// computer's full folder path into every hook instead, which only works on the computer it ran on.
"use strict"

const fs = require("node:fs")
const path = require("node:path")

const root = path.resolve(__dirname, "..")
const STARTERS = { run: "plugin-hook-bootstrap.js", lifecycle: "lifecycle-hook-bootstrap.js", after: "posttooluse-dispatcher.js" }

const inHooks = (name) => `scripts/hooks/${name}.js`

let [kind, ...args] = process.argv.slice(2)
if (kind === "run") args = args.length === 1 ? ["node", inHooks(args[0])] : ["node", inHooks("run-with-flags"), args[0], inHooks(args[1]), args[2]]
if (kind === "lifecycle") args = [args[0], inHooks(args[1]), args[2], args[3]]
const script = Object.hasOwn(STARTERS, kind ?? "") ? path.join(root, "scripts", "hooks", STARTERS[kind]) : undefined
if (!script || !fs.existsSync(script)) {
  // A missing file must never stop the work.
  process.stderr.write(`[ECC] hook skipped: ${script ? "its files are missing" : `unknown kind "${kind}"`}\n`)
  process.exit(0)
}

process.env.CLAUDE_PLUGIN_ROOT = root
process.env.ECC_PLUGIN_ROOT = root
process.argv = [process.argv[0], script, ...args]
// ECC's starters only run by themselves when no main file is set, which is how its own installer
// starts them. Without this they load, do nothing and report no problem.
process.mainModule = undefined
const starter = require(script)
if (kind !== "run") starter.cli()
