---
description: Sweep blocked epic issues and move coordination state to ready when dependencies are closed. Does not reopen GitHub issues.
---

# /epic-unblock

Sweep blocked epics whose declared dependencies are complete.

If a source-only plugin install reports missing `sql.js`, install ECC’s locked production dependencies once with `npm --prefix "<ecc-runtime-root>" ci --omit=dev --ignore-scripts`. Replace `<ecc-runtime-root>` with the installed ECC directory.

Use a trusted ECC checkout or plugin directory with ECC’s own `package.json` and `package-lock.json` for the locked install, not the OpenCode config directory. When running a copied OpenCode script, use `export NODE_PATH="<ecc-runtime-root>/node_modules"` in the host environment so it can use those installed dependencies. For an ECC checkout or a project-scoped install you trust, use `export CLAUDE_PLUGIN_ROOT="<trusted-ecc-root>"` with that directory; the working directory alone does not select executable scripts.

```bash
ECC_ROOT="${CLAUDE_PROJECT_DIR}/.claude"
if [ -z "$ECC_ROOT" ] || [ ! -f "$ECC_ROOT/scripts/github-coordination.js" ]; then
  echo 'ECC command script not found. Check the ECC plugin or install directory.' >&2
  exit 1
fi
node "$ECC_ROOT/scripts/github-coordination.js" unblock --repo <owner/repo>
```

What this does:

1. Scans epic issues in the repository.
2. Checks each blocked epic's dependency list.
3. Moves epics whose dependency check passes to ready.
4. Updates labels, comments, and local snapshots.

The default scan limit is 100 results per query. Use `--limit <N>` for larger repositories. This bounded scan does not guarantee that every epic or dependency is found.

Blocked epics with no dependencies also move to ready, regardless of why they were blocked. A changes-requested review is not cleared; ready does not mean review approval.

Related workflows (not aliases):

- `/loop-status`
