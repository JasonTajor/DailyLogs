# devlog

> An interactive CLI for developer **checklists** and **worklogs**. Answer a few prompts, get a clean **PDF** titled `Surname, Firstname - Date`. Plan before you work, record after.

```bash
devlog checklist
```

You're asked for your name and position **once**. It's saved, so from then on
`devlog checklist` and `devlog worklog` go straight to the work — no repeating
yourself. Run it inside a git repo and it reads your project automatically.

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

Run instantly, no install:

```bash
npx devlog-cli checklist
```

Or install globally so `devlog` is a command everywhere:

```bash
npm install -g devlog-cli
```

Requires Node.js 16+.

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

## The workflow

**Start of day / sprint →** `devlog checklist`. Enter your tasks and priorities.

**End of day / sprint →** `devlog worklog`. Fill in what actually happened.

Two PDFs, one honest record of the work.

---

## License

MIT © contributors
