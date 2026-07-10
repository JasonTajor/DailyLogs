---
description: Save your name and position so devlog never asks again
argument-hint: [name and role, e.g. "John Doe, Frontend Developer"]
allowed-tools: Bash(node:*), Read, Write
---

Save the user's devlog profile — surname, first name, and position. It is stored once at `~/.config/devlog/config.json` and reused by every future checklist and worklog.

The user may have supplied their details already: `$ARGUMENTS`

## 1. Check what already exists

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/devlog.mjs" whoami --json
```

If `hasProfile` is `true`, show the user the saved `profile` and confirm they actually want to replace it before continuing.

## 2. Collect the details

You need three fields:

| Field | Required | Notes |
|---|---|---|
| `surname` | yes | Family name — this sorts the PDF title |
| `firstname` | yes | |
| `position` | no | e.g. `Frontend Developer` |

If `$ARGUMENTS` contains enough to fill these in, parse it and **confirm your reading back to the user** before saving — getting a surname and first name the wrong way round is easy and the mistake ends up in every PDF title.

Otherwise ask for what is missing. Do not guess a name from the git config, the OS user, or the repo. This name goes on a document the user hands to their team.

## 3. Save

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/devlog.mjs" setup --json '{"surname":"Doe","firstname":"John","position":"Frontend Developer"}'
```

If quoting inline JSON is awkward in the current shell, write the payload to a temp file and pass `--json @<path>` instead.

## 4. Report

On success it prints `{ "ok": true, "savedTo": "...", "profile": { "display": "John Doe", "sortName": "Doe, John" } }`.

Confirm the saved name and tell the user their PDFs will be titled `Doe, John - <date>`. Mention that `/devlog:checklist` and `/devlog:worklog` will now run without asking again.
