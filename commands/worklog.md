---
description: Record after you work — build a devlog worklog PDF from today's commits
argument-hint: [notes, blockers, e.g. "blocked on staging creds"]
allowed-tools: Bash(node:*), Read, Write
---

Create a **development worklog PDF** recording the work the user actually did today.

Anything the user wants noted (may be empty): `$ARGUMENTS`

## 1. Read the project context

Run this and parse the JSON it prints:

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/devlog.mjs" context
```

You care about `profile`, `project`, `commits`, and `commitsAreToday`.

- If `profile` is `null`, stop and tell the user to run `/devlog:setup` first.
- If `commits` is empty, say so plainly. The worklog is still worth generating — it prints ruled lines for the user to complete by hand.
- If `commitsAreToday` is `false`, the listed commits are the user's most recent, **not** today's. Say that out loud rather than implying they did that work today.

## 2. Assemble the worklog

The `commits` array is already formatted for the PDF (`subject (hash, time)`). Pass it through as-is unless the user asks you to summarize or filter it. Do not rewrite commit subjects into something more flattering — this document is a record.

Turn `$ARGUMENTS` into `notes` entries: blockers, context, decisions, anything the team or client should know. Split distinct thoughts into separate bullets.

If the user gave you no arguments and there are commits, you may still offer a short note summarizing the day's theme — but ask before adding it.

## 3. Generate the PDF

Write the payload to a JSON file in a temp directory (not inside the user's repo):

```json
{
  "project": "acme-app",
  "sprint": "Sprint 4",
  "notes": ["Blocked on staging credentials from ops"]
}
```

Omit `commits` entirely and devlog collects them from git itself — that is the normal path. Only pass a `commits` array to override what git reported. Omit `sprint` unless the user mentions one. Then run:

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/devlog.mjs" worklog --json @<path-to-payload.json>
```

## 4. Report

The command prints `{ "ok": true, "path": "...", "title": "...", "commits": N }`.

Tell the user the file name and how many work items were collected. Remind them the PDF has nine sections with ruled lines to fill in at the end of the session — it is a form, not a finished document.

If it prints `"ok": false`:

- `needsSetup` → tell them to run `/devlog:setup`.
- `exists` → ask before re-running with `"force": true` in the payload.
- Anything else → show them the `error` string verbatim.

Finally, delete the temp payload file.
