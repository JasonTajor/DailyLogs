# devlog

> Developer **checklists** and **worklogs** as clean **PDFs** titled `Surname, Firstname - Date`. Plan before you work, record after. Use it as a **Claude Code plugin** or as a standalone CLI.

```bash
devlog checklist          # in your terminal
/devlog:checklist         # inside Claude Code
```

You're asked for your name and position **once**. It's saved, so from then on
`devlog checklist` and `devlog worklog` go straight to the work — no repeating
yourself. Run it inside a git repo and it reads your project automatically.

---

## Use it inside Claude Code

devlog ships as a Claude Code plugin. Add the marketplace, install it, and the
commands are available in every project:

```
/plugin marketplace add JasonTajor/DailyLogs
/plugin install devlog@devlog
```

That's it — no `npm install`, no global binary. The plugin fetches its own
dependency the first time you run a command.

| Command | What it does |
|---------|--------------|
| `/devlog:checklist` | Reads your repo, **drafts your tasks for you**, asks you to confirm, then writes the PDF |
| `/devlog:worklog` | Collects today's commits and your notes into a worklog PDF |
| `/devlog:setup` | Saves your name and position, or replaces them later |
| `/devlog:whoami` | Shows the saved profile |

You don't have to run `/devlog:setup` first. The first time you run `checklist`
or `worklog` without a saved profile, Claude asks for your name and position,
saves them, and carries straight on to the PDF. It won't generate a document
with no name on it.

The difference from the bare CLI is the drafting. The CLI *suggests* raw tasks
from git (`Address TODO: handle token refresh (auth.js:42)`); Claude reads the
actual code around them and proposes the real task
(`Implement the token refresh flow in auth.js`), drops the noise, and shows you
the plan before anything is written.

```
> /devlog:checklist finish the OAuth token refresh

  Tasks
  1. Implement the token refresh flow in auth.js       High
  2. Add tests covering token expiry and refresh fail  Medium
  3. Remove or commit wip.js before opening a PR       Low

  Goals: OAuth login works end-to-end against a real token expiry
  Does this look right?

> yes

  ✓ Doe, John - 2026-07-10 - Checklist.pdf — 3 tasks
```

Nothing is generated until you say so.

---

## Project-aware (git)

Run devlog inside a git repository and it uses your actual work as context:

- **`worklog` collects today's commits** automatically into a "Work Completed
  Today" section — your record of work writes itself.
- **`checklist` suggests tasks** based on the project: your current branch,
  unfinished branches, `TODO`/`FIXME` comments, and uncommitted changes. You
  accept, skip, or edit each suggestion one at a time.
- The **project name** is pre-filled from the repo.

```
$ devlog checklist
Reading project context from git repo "acme-app" on feature/oauth-login.

Suggested tasks from your project (git):
  • Commit or finish 2 uncommitted changes  [High]  add? [Y/n/e]: y
  • Continue work on branch "feature/oauth-login"  [High]  add? [Y/n/e]: y
  • Address TODO: handle token refresh (auth.js:42)  [Low]  add? [Y/n/e]: e
    Edit: Implement token refresh flow
```

Not in a git repo, or don't want it? Everything still works manually — or pass
`--no-git`.

---

## Set it up once

The first time you run any command, devlog asks for your details and saves them:

```
$ devlog checklist
No profile found yet — let's set one up.
Surname: Doe
First name: John
Position / role (e.g. Frontend Developer): Frontend Developer
✓ Saved your profile (~/.config/devlog/config.json)
```

Every run after that skips straight to the tasks. To view or change what's
saved:

```bash
devlog whoami          # show saved name + position
devlog setup           # replace it
devlog checklist --reset   # re-enter it for one run
```

You can also override just for one document without changing your profile:

```bash
devlog worklog --name "Cruz, Maria" --position "QA Engineer"
```

---

## Install

**As a Claude Code plugin** — the commands appear in every project:

```
/plugin marketplace add JasonTajor/DailyLogs
/plugin install devlog@devlog
```

**As a CLI**, run instantly with no install:

```bash
npx devlog-cli checklist
```

Or install globally so `devlog` is a command everywhere:

```bash
npm install -g devlog-cli
```

Requires Node.js 16+. The two install paths are independent — you can use
either or both.

---

## Usage

```
devlog <command> [options]
```

| Command | What it does |
|---------|--------------|
| `checklist` | Plan before you work — enter your tasks → PDF |
| `worklog` | Record after you work — a structured PDF to fill in |
| `setup` | Enter or replace your saved name and position |
| `whoami` | Show your saved profile |
| `context` | Print this repo's git context and suggested tasks as JSON |
| `help` | Show help |

| Option | Description |
|--------|-------------|
| `--reset` | Re-run setup for this one command |
| `--name <name>` | Use a different name once (`"Cruz, Maria"` or `"Maria Cruz"`) |
| `--position <role>` | Use a different position once |
| `--no-git` | Don't read the git repo for context |
| `--out <path>` | Output `.pdf` file, or a folder to drop it in |
| `--force` | Overwrite if the file already exists |

Both commands also let you **add notes one at a time** at the end — they're
rendered as a Notes section in the PDF.

---

## What the checklist flow looks like

```
$ devlog checklist
Let's set up your document.
Surname: Doe
First name: John
Date set automatically to 2026-07-10.

Project (optional): Acme App
Sprint / version (optional): Sprint 4

Now list your plan — the tasks for this checklist.
  Task 1: Set up CI pipeline
    Priority [H/M/L] (default M): H
  Task 2: Write auth unit tests
    Priority [H/M/L] (default M): M
  Task 3:            ← blank Enter finishes

Goals — outcomes you want by the end (optional)
  1. Green build on main
  2.

✓ PDF created: Doe, John - 2026-07-10 - Checklist.pdf
```

Surname and first name are required. The date is always today. Everything
else is optional — press Enter to skip.

---

## The output

A single-page (or two) A4 PDF with:

- A title bar reading **`Surname, Firstname - Date`** — this is what shows in the
  browser/reader tab.
- Project · Developer · Date · Sprint header.
- Your tasks as a checklist with priority labels and tick boxes.
- Goals and deliverables (typed in, or blank lines to write on).

The **worklog** PDF has the full nine-section structure (checklist completion,
additional tasks, summary, blockers, next priorities, time spent, status, notes)
with ruled lines to complete at the end of your session.

---

## Scripting it (JSON in, JSON out)

Add `--json` to any command and devlog stops asking questions. It takes a JSON
payload and prints a JSON result — this is how the Claude Code plugin drives it,
and it works just as well from a shell script or CI.

```bash
devlog context                                    # git context + suggestions
devlog setup --json '{"surname":"Doe","firstname":"John"}'
devlog checklist --json @plan.json                # from a file
devlog worklog  --json - < plan.json              # from stdin
```

The payload can be inline JSON, `@a-file.json`, or `-` for stdin.

```jsonc
// checklist payload — only "tasks" is required
{
  "project": "acme-app",
  "sprint": "Sprint 4",
  "tasks": [
    { "task": "Implement the token refresh flow", "priority": "High" },
    "A bare string works too — it defaults to Medium"
  ],
  "goals": ["Green build on main"],
  "deliverables": ["Working OAuth login"],
  "notes": ["Pairing with Sam after lunch"],
  "out": "./sprint-4",
  "force": false
}
```

A worklog takes the same shape minus `tasks`/`goals`/`deliverables`; omit
`commits` and it collects them from git itself.

Success prints `{ "ok": true, "path": "…", "title": "…" }` and exits `0`.
Any failure prints `{ "ok": false, "error": "…" }` and exits `1`, so
`||` and `set -e` behave the way you'd expect.

---

## The workflow

**Start of day / sprint →** `devlog checklist`. Enter your tasks and priorities.

**End of day / sprint →** `devlog worklog`. Fill in what actually happened.

Two PDFs, one honest record of the work.

---

## License

MIT © contributors
