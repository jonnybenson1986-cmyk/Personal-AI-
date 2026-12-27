---
description: Check epic dependencies and record the result in coordination state.
---

# /epic-validate

Validate a single epic issue before publishing or review handoff.

If a source-only plugin install reports missing `sql.js`, install ECC’s locked production dependencies once with `npm --prefix "<ecc-runtime-root>" ci --omit=dev --ignore-scripts`. Replace `<ecc-runtime-root>` with the installed ECC directory.

Use a trusted ECC checkout or plugin directory with ECC’s own `package.json` and `package-lock.json` for the locked install, not the OpenCode config directory. When running a copied OpenCode script, use `export NODE_PATH="<ecc-runtime-root>/node_modules"` in the host environment so it can use those installed dependencies. For an ECC checkout or a project-scoped install you trust, use `export CLAUDE_PLUGIN_ROOT="<trusted-ecc-root>"` with that directory; the working directory alone does not select executable scripts.

```bash
ECC_ROOT="${CLAUDE_PROJECT_DIR}/.claude"
if [ -z "$ECC_ROOT" ] || [ ! -f "$ECC_ROOT/scripts/github-coordination.js" ]; then
  echo 'ECC command script not found. Check the ECC plugin or install directory.' >&2
  exit 1
fi
node "$ECC_ROOT/scripts/github-coordination.js" validate <issue-number> --repo <owner/repo>
```

What this checks:

- Checks whether declared dependencies are closed and records the result in coordination state.
- Missing or malformed coordination blocks fall back to defaults. This is not a successful-parse guarantee.
- Does not enforce `policy.validation` or verify CI success. It can overwrite an existing validation state with its result. Do not use it alone as a release or review approval gate.

Dependency checks scan the first 200 issues by default. A closed dependency outside that window is treated as missing. Increase the window with `--limit <N>` for larger repositories; both validate and publish honor this option.

Related workflows (not aliases):

- `/quality-gate`
