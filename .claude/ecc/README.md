# ECC in this project

Agents, skills, commands and hooks for coding sessions with Claude Code, from
<https://github.com/affaan-m/ECC>, version 2.2.3, commit `88e768f5966094ce7ee163d205ce61c0a566ae31`,
under the MIT License (`LICENSE` in this folder). `REFERENCE.md` lists all of it.

None of this is part of the website: Netlify publishes only the built app.

## What was changed

- **Paths.** ECC's installer writes the full folder path of the computer it runs on into every hook, and
  its commands look for ECC in the home folder. Here they all use this project's own `.claude/`. Hooks
  start through `.claude/hooks/ecc.js`.
- **Names.** Claude Code uses a project's command in place of its own when they share a name. These were
  renamed so both stay available: `/code-review` → `/ecc-code-review`, `/plan` → `/ecc-plan`,
  `/checkpoint` → `/ecc-checkpoint`, `security-review` → `ecc-security-review`, `deep-research` →
  `ecc-deep-research`. Mentions inside ECC's own files were changed to match.
- **Missing scripts.** ECC's installer for a single project leaves out scripts that `/plan-canvas`,
  `/ui-canvas`, `/loop-status` and the `/epic-…` commands call. They're included here.
- **Left out.** ECC's rules (they'd be added to every session, for 20 or so languages), its translated
  documentation, its settings for other coding tools, and its own release scripts.
- **Packages.** Four development-only packages are in `package.json` for ECC's scripts: `@iarna/toml`,
  `ajv`, `js-yaml` and `sql.js`. Run `npm install` once after getting the project. The hooks work without.

## Switches

In `env` in `.claude/settings.json`. To change one only for yourself, put it in
`.claude/settings.local.json`, which isn't committed.

| Setting | Here | What it does |
| --- | --- | --- |
| `ECC_HOOKS_ENABLED` | not set (on) | `false` turns every ECC hook off |
| `ECC_HOOK_PROFILE` | `standard` | `minimal` for the fewest, `strict` for more reminders and checks before a commit |
| `ECC_DISABLED_HOOKS` | not set | Turns off hooks by id, separated by commas |
| `ECC_GATEGUARD` | `off` | `on` stops the first edit of every file until Claude has listed who uses it and what could break |
| `ECC_SKIP_LLM_SUMMARY` | `1` | Remove it to have session summaries written by Claude, which uses some of your Claude allowance |
| `ECC_MCP_HEALTH_FAIL_OPEN` | `yes` | Remove it to block a connector for a while after it fails, instead of only saying so |
| `ECC_BLOCK_DESTRUCTIVE` | not set | `1` refuses commands that delete permanently, rewrite history or force a push |
| `ECC_GOVERNANCE_CAPTURE`, `ECC_CAPSULE_RECORDING` | not set | `1` keeps a log of risky actions, or of whole sessions |

Six skills run only when you type their name, because they sell a service or spend money:
`ito-compute`, `ito-inference`, `ito-training`, `ito-baskets`, `nasiko-control-plane` and
`agent-payment-x402` (`skillOverrides` in `settings.json`).

## What the hooks keep

ECC keeps notes about sessions on the computer they run on, in the home folder (`~/.claude/` and
`~/.local/share/ecc-homunculus/`): short session summaries, commands that were run, and what each tool
was used for, with anything that looks like a key removed. The hooks don't send them anywhere. In a cloud
session they go when the session ends.

## Needs something extra

- `/multi-plan`, `/multi-execute`, `/multi-workflow`, `/multi-backend` and `/multi-frontend`: the separate
  `ccg-workflow` program, with Codex and Antigravity.
- `/astra-review` and `/santa-loop`: another company's AI, which your code is sent to.
- `/jira`, `/epic-…` and `/pr`: a Jira or GitHub account.
- Skills named after a service (`exa-search`, `fal-ai-media`, `videodb`, `x-api`,
  `mailtrap-email-integration`, `nutrient-document-processing` and others): that service's own key.

## Updating

Don't use `/auto-update` or ECC's installer on this project: they'd put back the paths and names above.
Ask Claude to bring in the newer version the same way.
