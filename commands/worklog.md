---
description: Record after you work — build a devlog worklog PDF from today's commits
argument-hint: [notes, blockers, e.g. "blocked on staging creds"]
allowed-tools: Bash(node:*), Bash(git:*), Read, Write, Grep, Glob
---

Create a **development worklog PDF** recording the work the user actually did today, reconciled against the checklist they planned that morning.

Anything the user wants noted (may be empty): `$ARGUMENTS`

## 1. Read the project context

Run this and parse the JSON it prints:

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/devlog.mjs" context
```

To rebuild an older day's worklog, pass `--date YYYY-MM-DD`; every step below then refers to that date instead of today.

You care about `profile`, `project`, `commits`, `commitsAreToday`, `hasChecklist`, and `checklist`.

- If `commits` is empty, say so plainly.
- If `commitsAreToday` is `false`, the listed commits are the user's most recent, **not** today's. Say that out loud rather than implying they did that work today.

## 2. Profile gate — nothing is generated without a name

If `profile` is not `null`, skip to step 3.

If `profile` is `null`, you must obtain the developer's **surname**, **first name**, and **position** before doing anything else. Ask for them directly — do not hand the user off to `/devlog:setup`, and do not offer to continue without them.

- `$ARGUMENTS` may already contain some of it. Use what is there.
- Never guess a name from git config, the OS user, the repo, or an email address. This name is printed on a document the user hands to their team.
- If the reply is missing a required field, ask again **naming only what is still missing**. Keep asking until you have surname and first name. A worklog with no name on it is not worth generating, so there is no fallback path here.
- Position is printed but not required by the CLI. Ask for it in the same breath as the name, and ask again once if the user skips it. If they decline a second time, save an empty position and move on rather than deadlocking.

Then save it — this happens once, and every later run reads it back:

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/devlog.mjs" setup --json '{"surname":"Doe","firstname":"John","position":"Frontend Developer"}'
```

Splitting a bare `John Doe` into the wrong surname is easy, and the mistake ends up in the title of every PDF. Do not block on confirming it — save, then state the saved `sortName` when you report in step 6.

## 3. Checklist gate — a worklog reconciles a plan against reality

Section 1 of the worklog is "Checklist Completion". With no plan to compare against, that section and most of the ones after it come out as blank ruled lines, which is what makes a worklog worthless. So obtain the plan before writing anything.

**If `hasChecklist` is `true`**, `checklist.tasks` is that day's plan, already cached. Use it and go to step 4.

**If `hasChecklist` is `false`**, no plan was recorded. Work down this ladder and stop at the first rung that yields one:

1. **Look for one on disk.** Search the repo for a checklist covering that date — `docs/`, the repo root, and any path matching `*checklist*` or the date itself. Read what you find. If several look plausible, show the user the candidates and ask which to use, or whether to merge them.
2. **Ask the user for it.** If nothing turns up, ask: *"I have no checklist recorded for `<date>`. Do you have one — a file, a doc, a ticket, or pasted text? If not, say so and I'll reconstruct one from your commits."* Then wait. Do not skip ahead while the question is unanswered.
3. **Reconstruct it from git.** Only once the user confirms they have none, build the plan from what the day's commits and the repo actually show, plus `suggestions` from step 1. Say plainly, in the PDF and to the user, that the checklist was reconstructed after the fact from commits rather than written in advance — a reader must never mistake a reconstruction for a plan.

Whichever rung you land on, cache it so this never has to happen again for that date:

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/devlog.mjs" import-checklist --json @<path-to-checklist.json>
```

Payload: `{ "date": "2026-07-10", "project": "acme-app", "source": "docs/checklist.pdf", "tasks": [{ "group": "Section name", "items": ["Task one", "Task two"] }] }`. Keep the checklist's own groups and its own wording — you are recording the plan, not rewriting it.

## 4. Verify every task against the repository

This is the work. For **each** task in the checklist, establish what actually happened, then assign exactly one status:

| Status | Means |
|---|---|
| `Completed` | You confirmed it in the repo. |
| `Partial` | Real progress, demonstrably not finished. |
| `Not Done` | No evidence it was started. |

Check the repo, not the commit messages. A commit subject saying "design-system unification" does not prove the 475 `gray-*` classes are gone — `grep` and count them. Does the file exist? Does the token appear in `globals.css`? Did the `window.confirm()` calls actually go? Read, grep, and count.

Every task needs an `evidence` string: the concrete fact that decided the status. `"File exists, 214 LOC, added in 1d25a4e"` or `"475 gray-* down to 190 across 66 files"` or `"Hungarian and Footlong still both at ₱59"`. A status with no evidence is a guess wearing a uniform.

Rules that keep this document honest:

- **Never mark a task `Completed` because it sounds done.** If you cannot find the evidence, it is `Not Done`, and the evidence line says what you looked for and did not find.
- **`Partial` is not a hedge.** Use it when you can name what landed and what did not. If you genuinely cannot tell, say so in the evidence and mark it `Not Done`.
- **Uncommitted changes are not completed work.** If the working tree is dirty, the change is not in the record; at best it is `Partial`, and the evidence must say so.
- Tasks the checklist itself flags as impossible (a repo that is not on this machine, a blocked decision) are `Not Done` with that as the reason. Do not quietly drop them.

Then sort the remainder:

- `additionalTasks` — real work in the commits that no checklist task covers.
- `notCompleted` — every `Not Done` task, each with the honest `reason`.
- `blockers` — what is outside the user's control. Uncommitted changes and undecided design gates belong here.
- `nextPriorities` — what to pick up next, most important first. The `Partial` tasks usually lead.
- `overallStatus` — `On Schedule`, `Slight Delay`, or `Delayed`, judged against the plan's own scope.

Do not compute the summary counts. devlog derives section 3 from the statuses you assign, so the numbers can never contradict the table above them.

Turn `$ARGUMENTS` into `notes` entries. Do not stop to ask about notes, a sprint label, or a summary of the day's theme — generate, then say what you left out.

## 5. Generate the PDF

Write the payload to a JSON file in a temp directory (not inside the user's repo):

```json
{
  "project": "acme-app",
  "checklistSource": "docs/checklist-2026-07-10.pdf",
  "checklistCompletion": [
    { "group": "Customer-facing display", "items": [
      { "task": "New route app/(pos)/customer-display/page.tsx", "status": "Completed", "evidence": "File exists, 214 LOC, added in 1d25a4e." },
      { "task": "Set the 7 product prices", "status": "Not Done", "evidence": "Hungarian and Footlong still both at ₱59." }
    ]}
  ],
  "additionalTasks": [{ "task": "Mobile cart bar", "reason": "Not planned; shipped in 1d25a4e." }],
  "notCompleted": [{ "task": "Set the 7 product prices", "reason": "Placeholder values never replaced." }],
  "blockers": [{ "task": "165 uncommitted changes", "reason": "Working tree not clean; the work is not in the record." }],
  "nextPriorities": [{ "task": "Finish the token codemod", "reason": "" }],
  "overallStatus": "Slight Delay",
  "notes": ["Blocked on staging credentials from ops"]
}
```

Omit `commits` and devlog collects them from git itself — that is the normal path. Omit `sprint` unless the user mentions one. Then run:

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/devlog.mjs" worklog --json @<path-to-payload.json>
```

## 6. Report

The command prints `{ "ok": true, "path": "...", "title": "...", "commits": N, "checklistTasks": N }`.

Give the user the file name, the task count, and the headline split — how many Completed, Partial, Not Done. If you saved a profile in step 2, state its `sortName`. If the checklist was reconstructed in step 3 rather than written in advance, say so again here.

If it prints `"ok": false`:

- `needsSetup` → the save in step 2 did not take. Go back to step 2, do not tell the user to run `/devlog:setup`.
- `exists` → a worklog for that day is already on disk. Overwriting it destroys anything the user wrote in it by hand, so ask before re-running with `"force": true`. This is the one question worth stopping for.
- Anything else → show them the `error` string verbatim.

Finally, delete the temp payload file.
