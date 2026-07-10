---
description: Plan before you work — build a devlog checklist PDF from your git context
argument-hint: [focus for today, e.g. "finish the auth refactor"]
allowed-tools: Bash(node:*), Read, Write
---

Create a **development checklist PDF** for the user's planned work today.

The user's stated focus for this session (may be empty): `$ARGUMENTS`

## 1. Read the project context

Run this and parse the JSON it prints:

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/devlog.mjs" context
```

It returns `profile`, `project`, `branch`, `uncommittedChanges`, `branches`, `todos`, and `suggestions`.

- If `profile` is `null`, the user has no saved profile. Stop and tell them to run `/devlog:setup` first. Do not invent a name.
- If `repo` is `false`, there is no git context. Skip straight to step 2 and build the checklist from `$ARGUMENTS` and what the user tells you.

## 2. Propose the tasks

Draft a checklist of **3–7 tasks**, each with a priority of `High`, `Medium`, or `Low`.

Build them from, in order of weight:

1. `$ARGUMENTS` — if the user named a focus, it is the highest-priority task and shapes the rest.
2. The `suggestions` array from step 1 — these already encode uncommitted work, the current branch, and TODOs.
3. Your own reading of the repo, if the suggestions are thin. Look at the branch name and recent commits and infer the natural next step.

Rewrite the raw suggestions into task phrasing a developer would actually write. `Address TODO: handle token refresh (auth.js:42)` is a fine starting point, but `Implement the token refresh flow in auth.js` is the real task. Drop suggestions that are noise.

Then optionally draft **goals** (outcomes that should be true by end of day — not tasks) and **deliverables** (finished things to hand over). Leave either empty if you have nothing substantive; blank ruled lines are printed for the user to fill in by hand.

**Show the user the proposed tasks, goals, and deliverables and ask them to confirm or adjust before generating anything.** Do not skip this — the whole point of the checklist is that the developer agrees with the plan.

## 3. Generate the PDF

Write the confirmed payload to a JSON file in a temp directory (not inside the user's repo):

```json
{
  "project": "acme-app",
  "sprint": "Sprint 4",
  "tasks": [
    { "task": "Implement the token refresh flow in auth.js", "priority": "High" },
    { "task": "Commit the 3 uncommitted changes on feature/oauth-login", "priority": "Medium" }
  ],
  "goals": ["Green build on main"],
  "deliverables": ["Working OAuth login"],
  "notes": []
}
```

Every key is optional except `tasks`. Omit `sprint` unless the user mentions one. Then run:

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/devlog.mjs" checklist --json @<path-to-payload.json>
```

The PDF is written to the **current working directory** unless the user asked otherwise (add `"out": "./some/dir"` or a `.pdf` path to the payload).

## 4. Report

The command prints `{ "ok": true, "path": "...", "title": "...", "tasks": N }`.

Tell the user the file name and the task count in one line. If it prints `"ok": false`:

- `needsSetup` → tell them to run `/devlog:setup`.
- `exists` → the file is already there. Ask whether to overwrite, and only then re-run with `"force": true` in the payload.
- Anything else → show them the `error` string verbatim.

Finally, delete the temp payload file.
