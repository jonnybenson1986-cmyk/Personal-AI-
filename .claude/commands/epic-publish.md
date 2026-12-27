---
description: Publish a validated epic update back to the issue and local cache.
---

# /epic-publish

Publish a validated coordination update to GitHub.

If a source-only plugin install reports missing `sql.js`, install ECC’s locked production dependencies once with `npm --prefix "<ecc-runtime-root>" ci --omit=dev --ignore-scripts`. Replace `<ecc-runtime-root>` with the installed ECC directory.

Use a trusted ECC checkout or plugin directory with ECC’s own `package.json` and `package-lock.json` for the locked install, not the OpenCode config directory. When running a copied OpenCode script, use `export NODE_PATH="<ecc-runtime-root>/node_modules"` in the host environment so it can use those installed dependencies. For an ECC checkout or a project-scoped install you trust, use `export CLAUDE_PLUGIN_ROOT="<trusted-ecc-root>"` with that directory; the working directory alone does not select executable scripts.

```bash
ECC_ROOT="${CLAUDE_PROJECT_DIR}/.claude"
if [ -z "$ECC_ROOT" ] || [ ! -f "$ECC_ROOT/scripts/github-coordination.js" ]; then
  echo 'ECC command script not found. Check the ECC plugin or install directory.' >&2
  exit 1
fi
node "$ECC_ROOT/scripts/github-coordination.js" publish <issue-number> --repo <owner/repo>
```

What this does:

1. Re-validates the epic before publishing.
2. Updates the coordination block in the issue body.
3. Appends a concise publish comment.
4. Records the final local snapshot.

Dependency checks scan the first 200 issues by default. A closed dependency outside that window is treated as missing. Increase the window with `--limit <N>` for larger repositories; both validate and publish honor this option.

Related workflows (not aliases):

- `/pr`
- `/prp-pr`
