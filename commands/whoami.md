---
description: Show the devlog profile that will be printed on your PDFs
allowed-tools: Bash(node:*)
---

Show the user their saved devlog profile.

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/devlog.mjs" whoami --json
```

If `hasProfile` is `true`, report the `display` name, the `position` if set, and the `sortName` — noting that `sortName` is what appears in the PDF title. Mention `configPath` so they know where it lives, and that `/devlog:setup` replaces it.

If `hasProfile` is `false`, tell them no profile is saved yet and that `/devlog:setup` will create one.
