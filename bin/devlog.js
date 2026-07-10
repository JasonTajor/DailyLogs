#!/usr/bin/env node
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import readline from "node:readline";
import { renderChecklist, renderWorklog } from "../lib/pdf.js";
import { loadConfig, saveConfig, hasProfile, profileHeader, configPath } from "../lib/config.js";
import { gatherContext, buildSuggestions, commitLines } from "../lib/gitcontext.js";
import { saveChecklist, loadChecklist, listChecklists, normalizeChecklistTasks } from "../lib/history.js";

const __dirname = dirname(fileURLToPath(import.meta.url));

const C = {
  reset: "\x1b[0m", bold: "\x1b[1m", dim: "\x1b[2m",
  green: "\x1b[32m", cyan: "\x1b[36m", yellow: "\x1b[33m", red: "\x1b[31m",
};
const log = (m = "") => process.stdout.write(m + "\n");

// A closed downstream pipe (e.g. `devlog whoami | head`) must not crash us.
process.stdout.on("error", (e) => { if (e.code === "EPIPE") process.exit(0); });
process.on("SIGPIPE", () => process.exit(0));

function pad(n) { return String(n).padStart(2, "0"); }
function today() {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function safeFilename(name) {
  return name.replace(/[<>:"/\\|?*\x00-\x1f]/g, "").replace(/\s+/g, " ").trim();
}

// ---- prompt helpers (robust for both TTY and piped stdin) ----------------
function makeRL() {
  const rl = readline.createInterface({ input: process.stdin, terminal: false });
  const queue = [];
  let waiting = null;
  let closed = false;
  rl.on("line", (line) => {
    if (waiting) { const w = waiting; waiting = null; w(line); }
    else queue.push(line);
  });
  rl.on("close", () => {
    closed = true;
    if (waiting) { const w = waiting; waiting = null; w(null); }
  });
  return {
    nextLine() {
      if (queue.length) return Promise.resolve(queue.shift());
      if (closed) return Promise.resolve(null);
      return new Promise((res) => { waiting = res; });
    },
    close() { rl.close(); },
  };
}
async function ask(rl, q) {
  process.stdout.write(q);
  const line = await rl.nextLine();
  return (line == null ? "" : line).trim();
}
async function askRequired(rl, q) {
  let ans = "";
  while (!ans) {
    ans = await ask(rl, q);
    if (!ans) log(`  ${C.red}This field is required.${C.reset}`);
  }
  return ans;
}
function normalizePriority(input) {
  const s = (input || "").trim().toLowerCase();
  if (["h", "high"].includes(s)) return "High";
  if (["l", "low"].includes(s)) return "Low";
  return "Medium";
}

// ---- profile (name + position, saved once) -------------------------------
async function runSetup(rl, { silent } = {}) {
  if (!silent) log(`${C.bold}One-time setup — this is saved so you're never asked again.${C.reset}`);
  const surname = await askRequired(rl, "Surname: ");
  const firstname = await askRequired(rl, "First name: ");
  const position = await ask(rl, "Position / role (e.g. Frontend Developer): ");
  const cfg = { surname, firstname, position };
  const path = saveConfig(cfg);
  log(`${C.green}✓ Saved your profile${C.reset} ${C.dim}(${path})${C.reset}`);
  log(`${C.dim}  ${firstname} ${surname}${position ? " · " + position : ""}${C.reset}\n`);
  return cfg;
}

// One-off overrides that never touch the saved profile.
function applyOverrides(cfg, { name, position } = {}) {
  let out = { ...(cfg || {}) };
  if (name && name !== true) {
    const dev = name.toString().trim();
    if (dev.includes(",")) {
      const [l, ...r] = dev.split(",");
      out = { ...out, surname: l.trim(), firstname: r.join(",").trim() };
    } else {
      const parts = dev.split(/\s+/); const last = parts.pop();
      out = { ...out, surname: last, firstname: parts.join(" ") || last };
    }
  }
  if (position && position !== true) out = { ...out, position };
  return out;
}

// Return a header from saved config, running setup the first time only.
async function resolveProfile(rl, args) {
  if (args.reset) return await runSetup(rl);
  let cfg = loadConfig();
  if (!hasProfile(cfg)) {
    log(`${C.yellow}No profile found yet — let's set one up.${C.reset}`);
    cfg = await runSetup(rl);
  }
  return applyOverrides(cfg, { name: args.name, position: args.position });
}

async function collectMeta(rl, defaults = {}) {
  const projQ = defaults.project
    ? `Project (${defaults.project}): `
    : "Project (optional): ";
  let project = await ask(rl, projQ);
  if (!project && defaults.project) project = defaults.project;
  const sprint = await ask(rl, "Sprint / version (optional): ");
  return { project, sprint };
}

// Walk the git-derived suggestions one at a time: accept / skip / edit.
async function reviewSuggestions(rl, suggestions) {
  if (!suggestions.length) return [];
  log(`\n${C.bold}Suggested tasks from your project (git):${C.reset}`);
  log(`${C.dim}For each: Enter/y to add, n to skip, e to edit.${C.reset}`);
  const accepted = [];
  for (const s of suggestions) {
    const a = (await ask(rl, `  • ${s.task}  ${C.dim}[${s.priority}]${C.reset}  add? [Y/n/e]: `)).toLowerCase();
    if (a === "n" || a === "no") continue;
    if (a === "e" || a === "edit") {
      const t = await ask(rl, `    Edit: `);
      if (t) accepted.push({ task: t, priority: s.priority });
      continue;
    }
    accepted.push({ task: s.task, priority: s.priority });
  }
  return accepted;
}

async function collectTasks(rl, existing = []) {
  if (existing.length) {
    log(`\n${C.bold}Add more tasks${C.reset} ${C.dim}(${existing.length} added so far — Enter on an empty task to finish).${C.reset}`);
  } else {
    log(`\n${C.bold}List your plan — the tasks for this checklist.${C.reset}`);
    log(`${C.dim}Enter one task at a time. Press Enter on an empty task to finish.${C.reset}`);
  }
  const tasks = [...existing];
  let i = tasks.length + 1;
  while (true) {
    const task = await ask(rl, `  Task ${i}: `);
    if (!task) {
      if (tasks.length === 0) { log(`  ${C.yellow}Add at least one task.${C.reset}`); continue; }
      break;
    }
    const priority = normalizePriority(await ask(rl, `    Priority [H/M/L] (default M): `));
    tasks.push({ task, priority });
    i++;
  }
  return tasks;
}

async function collectBullets(rl, label) {
  log(`\n${C.bold}${label}${C.reset} ${C.dim}(optional — Enter on an empty line to finish)${C.reset}`);
  const items = [];
  let i = 1;
  while (true) {
    const it = await ask(rl, `  ${i}. `);
    if (!it) break;
    items.push(it);
    i++;
  }
  return items;
}

function outputPath(header, date, kind, outArg) {
  const suffix = kind === "checklist" ? "Checklist" : "Worklog";
  const base = safeFilename(`${header.sortName} - ${date} - ${suffix}`);
  if (outArg && outArg !== true) {
    if (outArg.toLowerCase().endsWith(".pdf")) return outArg;
    return join(outArg, `${base}.pdf`);
  }
  return `${base}.pdf`;
}

function guardExisting(outPath, force) {
  const full = resolve(process.cwd(), outPath);
  if (existsSync(full) && !force) {
    log(`\n${C.red}✗${C.reset} ${outPath} already exists. Re-run with ${C.cyan}--force${C.reset} to overwrite.`);
    process.exit(1);
  }
  return full;
}

async function runChecklist(args) {
  const rl = makeRL();
  try {
    const cfg = await resolveProfile(rl, args);
    const header = profileHeader(cfg);
    const date = today();
    log(`${C.dim}Creating a checklist for ${header.display}${cfg.position ? " · " + cfg.position : ""} — ${date}.${C.reset}`);

    const ctx = args["no-git"] ? { repo: false } : gatherContext(process.cwd());
    if (ctx.repo) {
      log(`${C.dim}Reading project context from git repo "${ctx.name}"${ctx.branch ? " on " + ctx.branch : ""}.${C.reset}`);
    }
    log("");
    const meta = await collectMeta(rl, { project: ctx.repo ? ctx.name : "" });

    const suggested = await reviewSuggestions(rl, buildSuggestions(ctx));
    const tasks = await collectTasks(rl, suggested);
    const goals = await collectBullets(rl, "Goals — outcomes you want by the end");
    const deliverables = await collectBullets(rl, "Expected deliverables — what you'll hand over");
    const notes = await collectBullets(rl, "Notes — add one at a time");
    rl.close();

    const outPath = outputPath(header, date, "checklist", args.out);
    const full = guardExisting(outPath, args.force);
    await renderChecklist({ ...header, ...meta, date, tasks, goals, deliverables, notes }, full);
    saveChecklist(date, meta.project, { tasks, goals, deliverables, notes, sprint: meta.sprint, source: outPath });
    log(`\n${C.green}✓ PDF created:${C.reset} ${C.bold}${outPath}${C.reset}`);
    log(`${C.dim}  ${tasks.length} task${tasks.length === 1 ? "" : "s"} · titled "${header.sortName} - ${date}"${C.reset}`);
  } finally { rl.close(); }
}

async function runWorklog(args) {
  const rl = makeRL();
  try {
    const cfg = await resolveProfile(rl, args);
    const header = profileHeader(cfg);
    const date = today();
    log(`${C.dim}Creating a worklog for ${header.display}${cfg.position ? " · " + cfg.position : ""} — ${date}.${C.reset}`);

    const ctx = args["no-git"] ? { repo: false } : gatherContext(process.cwd());
    const commits = ctx.repo ? commitLines(ctx) : [];
    if (ctx.repo) {
      if (commits.length && ctx.commitsAreToday) {
        log(`${C.green}✓ Collected ${commits.length} commit${commits.length === 1 ? "" : "s"} from today${C.reset} ${C.dim}in "${ctx.name}".${C.reset}`);
      } else if (commits.length) {
        log(`${C.dim}No commits today — including your ${commits.length} most recent from "${ctx.name}".${C.reset}`);
      } else {
        log(`${C.dim}Repo "${ctx.name}" found, but no commits to collect.${C.reset}`);
      }
    }
    log("");
    const meta = await collectMeta(rl, { project: ctx.repo ? ctx.name : "" });
    const notes = await collectBullets(rl, "Notes — add one at a time");
    rl.close();

    const outPath = outputPath(header, date, "worklog", args.out);
    const full = guardExisting(outPath, args.force);
    await renderWorklog({ ...header, ...meta, date, commits, commitsAreToday: ctx.commitsAreToday, notes }, full);
    log(`\n${C.green}✓ PDF created:${C.reset} ${C.bold}${outPath}${C.reset}`);
    log(`${C.dim}  ${commits.length} work item${commits.length === 1 ? "" : "s"} collected · a structured worklog to complete.${C.reset}`);
  } finally { rl.close(); }
}

async function runWhoami() {
  const cfg = loadConfig();
  if (!hasProfile(cfg)) {
    log(`No profile saved yet. Run ${C.cyan}devlog setup${C.reset} (or just run a command — it'll ask once).`);
    return;
  }
  log(`${C.bold}${cfg.firstname} ${cfg.surname}${C.reset}${cfg.position ? " · " + cfg.position : ""}`);
  log(`${C.dim}Saved at ${configPath()}. Change it with ${C.reset}${C.cyan}devlog setup${C.reset}${C.dim} or ${C.reset}${C.cyan}--reset${C.reset}${C.dim}.${C.reset}`);
}

// ---- non-interactive mode -------------------------------------------------
// Lets an agent or a script drive devlog without a TTY: one JSON payload in,
// one JSON result out. The interactive flow above is untouched.

function emit(obj) { log(JSON.stringify(obj, null, 2)); }

function fail(message, extra = {}) {
  emit({ ok: false, error: message, ...extra });
  process.exit(1);
}

// Accepts inline JSON, "@path/to/file.json", or "-" for stdin.
function readPayload(value) {
  if (value == null || value === true || value === "") return {};
  const raw = value.toString();
  let text;
  try {
    if (raw === "-") text = readFileSync(0, "utf8");
    else if (raw.startsWith("@")) text = readFileSync(raw.slice(1), "utf8");
    else text = raw;
  } catch (e) {
    fail(`Could not read JSON payload: ${e.message}`);
  }
  text = text.trim();
  if (!text) return {};
  try {
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      fail("JSON payload must be an object.");
    }
    return parsed;
  } catch (e) {
    if (e.message.startsWith("JSON payload")) throw e;
    fail(`Could not parse JSON payload: ${e.message}`);
  }
}

function normalizeTasks(list) {
  return (Array.isArray(list) ? list : [])
    .map((t) => (typeof t === "string" ? { task: t } : t))
    .filter((t) => t && t.task)
    .map((t) => ({ task: String(t.task).trim(), priority: normalizePriority(t.priority) }))
    .filter((t) => t.task);
}

function normalizeBullets(list) {
  return (Array.isArray(list) ? list : []).map((s) => String(s).trim()).filter(Boolean);
}

function normalizeStatus(input) {
  const s = (input || "").toString().trim().toLowerCase();
  if (["completed", "complete", "done", "x"].includes(s)) return "Completed";
  if (["partial", "partially done", "in progress", "wip", "~"].includes(s)) return "Partial";
  return "Not Done";
}

// Section 1: groups of tasks with an outcome and the evidence for it.
function normalizeCompletion(list) {
  return (Array.isArray(list) ? list : [])
    .map((g) => ({
      group: String(g.group || "").trim(),
      items: (Array.isArray(g.items) ? g.items : [])
        .map((i) => ({
          task: String(i.task || "").trim(),
          status: normalizeStatus(i.status),
          evidence: String(i.evidence || "").trim(),
        }))
        .filter((i) => i.task),
    }))
    .filter((g) => g.items.length);
}

// Items that carry a reason: "not done, because…" / "blocked, because…".
function normalizeReasons(list) {
  return (Array.isArray(list) ? list : [])
    .map((i) => (typeof i === "string" ? { task: i, reason: "" } : i))
    .map((i) => ({ task: String(i.task || "").trim(), reason: String(i.reason || "").trim() }))
    .filter((i) => i.task);
}

// Counts are derived, never accepted from the caller — a summary that disagrees
// with the table above it is worse than no summary.
function summarize(groups, additional) {
  const items = groups.flatMap((g) => g.items);
  if (!items.length) return null;
  const count = (s) => items.filter((i) => i.status === s).length;
  const completed = count("Completed");
  const partial = count("Partial");
  const planned = items.length;
  // Partial credit at half weight: a day of half-finished tasks should not read
  // as either a rout or a triumph.
  const progress = Math.round(((completed + partial * 0.5) / planned) * 100);
  return {
    planned,
    completed,
    partial,
    notDone: count("Not Done"),
    additional: additional.length,
    progress,
  };
}

// Hours for section 7. Free-form on purpose — "3", "3.5", "~2h" and "not
// recorded" are all things a developer honestly writes on this line.
const TIME_KEYS = ["planning", "development", "testing", "bugFixes", "meetings", "total"];
function normalizeTimeSpent(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return {};
  const out = {};
  for (const k of TIME_KEYS) {
    const v = String(input[k] ?? "").trim();
    if (v) out[k] = v;
  }
  return out;
}

function normalizeOverall(input) {
  const s = (input || "").toString().trim().toLowerCase();
  if (s.startsWith("on")) return "On Schedule";
  if (s.startsWith("slight")) return "Slight Delay";
  if (s.startsWith("delay")) return "Delayed";
  return "";
}

// Sections the caller left empty that the data can answer for itself. A section
// is only ever filled from facts already in the document — the statuses above
// it, or the repo it was generated in. Nothing here invents anything; a section
// with no honest answer stays empty and the renderer drops it.
function prefillWorklog(payload, groups, summary, ctx) {
  const items = groups.flatMap((g) => g.items);
  const out = {
    notCompleted: normalizeReasons(payload.notCompleted),
    blockers: normalizeReasons(payload.blockers),
    nextPriorities: normalizeReasons(payload.nextPriorities),
    overallStatus: normalizeOverall(payload.overallStatus),
    notes: normalizeBullets(payload.notes),
  };

  // Every Not Done task, with the evidence as its reason. This section is just
  // a re-cut of section 1, so leaving it blank while section 1 lists failures
  // would be a contradiction.
  if (!out.notCompleted.length) {
    out.notCompleted = items
      .filter((i) => i.status === "Not Done")
      .map((i) => ({ task: i.task, reason: i.evidence }));
  }

  // Partial work leads, because it is closest to done; then what never started.
  if (!out.nextPriorities.length) {
    out.nextPriorities = [
      ...items.filter((i) => i.status === "Partial"),
      ...items.filter((i) => i.status === "Not Done"),
    ].slice(0, 5).map((i) => ({ task: i.task, reason: "" }));
  }

  // A dirty tree is the one blocker devlog can see for itself.
  if (!out.blockers.length && ctx.repo && ctx.changes > 0) {
    out.blockers = [{
      task: `${ctx.changes} uncommitted change${ctx.changes === 1 ? "" : "s"} in the working tree`,
      reason: "Not in the record, and not reviewable until committed.",
    }];
  }

  // Derived from the counts, not guessed. Partial counts half, as in the summary.
  if (!out.overallStatus && summary) {
    out.overallStatus = summary.progress >= 90 ? "On Schedule"
      : summary.progress >= 60 ? "Slight Delay"
      : "Delayed";
  }

  if (!out.notes.length && ctx.repo && ctx.branch) {
    out.notes = [`Work done on branch ${ctx.branch}.`];
  }

  return out;
}

// Dump everything devlog knows about this repo, so a caller can propose tasks.
// `--date` reads the cached checklist for an earlier day, which is how a
// worklog gets rebuilt after the fact.
function runContext(args = {}) {
  const cfg = loadConfig();
  const ctx = gatherContext(process.cwd());
  const date = (args.date && args.date !== true) ? String(args.date) : today();
  const project = ctx.repo ? ctx.name : "";
  const checklist = loadChecklist(date, project);
  emit({
    ok: true,
    date,
    cwd: process.cwd(),
    profile: hasProfile(cfg) ? profileHeader(cfg) : null,
    repo: !!ctx.repo,
    project,
    branch: ctx.repo ? ctx.branch : "",
    uncommittedChanges: ctx.repo ? ctx.changes : 0,
    branches: ctx.repo ? ctx.branches : [],
    todos: ctx.repo ? ctx.todos : [],
    commits: ctx.repo ? commitLines(ctx) : [],
    commitsAreToday: ctx.repo ? !!ctx.commitsAreToday : false,
    suggestions: buildSuggestions(ctx),
    // null means: no plan was recorded for this day. The worklog cannot
    // reconcile against nothing, so the caller must obtain one first.
    checklist,
    hasChecklist: !!checklist,
  });
}

// Store a checklist devlog did not generate — one the developer already wrote
// elsewhere (a PDF, a doc, a ticket) — so the worklog can reconcile against it.
function runImportChecklist(args) {
  const payload = readPayload(args.json);
  const ctx = gatherContext(process.cwd());
  const date = payload.date || today();
  const project = payload.project || (ctx.repo ? ctx.name : "");
  const tasks = normalizeChecklistTasks(payload.tasks);
  if (!tasks.length) {
    fail('An imported checklist needs "tasks": ["…"] or [{ "group": "…", "items": ["…"] }].');
  }
  const path = saveChecklist(date, project, {
    tasks,
    goals: normalizeBullets(payload.goals),
    deliverables: normalizeBullets(payload.deliverables),
    notes: normalizeBullets(payload.notes),
    sprint: payload.sprint || "",
    source: payload.source || "imported",
  });
  emit({ ok: true, date, project, tasks: tasks.length, cachedAt: path });
}

function runHistory() {
  emit({ ok: true, checklists: listChecklists() });
}

function runJsonSetup(args) {
  const payload = readPayload(args.json);
  const cfg = applyOverrides(loadConfig(), { name: payload.name, position: payload.position });
  const surname = (payload.surname || cfg.surname || "").trim();
  const firstname = (payload.firstname || cfg.firstname || "").trim();
  const position = (payload.position ?? cfg.position ?? "").trim();
  if (!surname || !firstname) {
    fail('Setup needs "surname" and "firstname" (or "name": "Doe, John").');
  }
  const saved = { surname, firstname, position };
  emit({ ok: true, savedTo: saveConfig(saved), profile: profileHeader(saved) });
}

function runJsonWhoami() {
  const cfg = loadConfig();
  emit(hasProfile(cfg)
    ? { ok: true, hasProfile: true, configPath: configPath(), profile: profileHeader(cfg) }
    : { ok: true, hasProfile: false, configPath: configPath() });
}

async function runJsonDocument(kind, args) {
  const payload = readPayload(args.json);
  const cfg = applyOverrides(loadConfig(), {
    name: payload.name ?? args.name,
    position: payload.position ?? args.position,
  });
  if (!hasProfile(cfg)) {
    fail('No saved profile. Run "devlog setup --json" first, or pass "name" in the payload.', { needsSetup: true });
  }

  const header = profileHeader(cfg);
  const date = payload.date || today();
  const noGit = payload.noGit ?? args["no-git"] ?? false;
  const ctx = noGit ? { repo: false } : gatherContext(process.cwd());

  const outPath = outputPath(header, date, kind, payload.out ?? args.out);
  const force = payload.force ?? args.force ?? false;
  const full = resolve(process.cwd(), outPath);
  if (existsSync(full) && !force) {
    fail(`${outPath} already exists. Pass "force": true to overwrite.`, { path: outPath, exists: true });
  }

  const common = {
    ...header,
    project: payload.project || (ctx.repo ? ctx.name : ""),
    sprint: payload.sprint || "",
    date,
    notes: normalizeBullets(payload.notes),
  };
  const title = `${header.sortName} - ${date}`;

  if (kind === "checklist") {
    const tasks = normalizeTasks(payload.tasks);
    if (!tasks.length) {
      fail('A checklist needs at least one task: "tasks": [{ "task": "…", "priority": "High" }].');
    }
    const goals = normalizeBullets(payload.goals);
    const deliverables = normalizeBullets(payload.deliverables);
    await renderChecklist({ ...common, tasks, goals, deliverables }, full);
    // Cache the plan so this evening's worklog has something to reconcile against.
    const cachedAt = saveChecklist(date, common.project, {
      tasks, goals, deliverables, notes: common.notes, sprint: common.sprint, source: outPath,
    });
    emit({ ok: true, kind, path: outPath, absolutePath: full, title, tasks: tasks.length, cachedAt });
  } else {
    const commits = Array.isArray(payload.commits)
      ? normalizeBullets(payload.commits)
      : (ctx.repo ? commitLines(ctx) : []);
    const checklistCompletion = normalizeCompletion(payload.checklistCompletion);
    const additionalTasks = normalizeReasons(payload.additionalTasks);
    const summary = summarize(checklistCompletion, additionalTasks);
    const filled = prefillWorklog(payload, checklistCompletion, summary, ctx);
    const timeSpent = normalizeTimeSpent(payload.timeSpent);
    await renderWorklog({
      ...common,
      commits,
      commitsAreToday: !!ctx.commitsAreToday,
      checklistCompletion,
      checklistSource: String(payload.checklistSource || "").trim(),
      additionalTasks,
      summary,
      timeSpent,
      ...filled,
    }, full);
    // Which numbered sections actually made it onto the page, in order.
    const ALL = ["Checklist Completion", "Additional Tasks Completed", "Summary of Work Completed",
      "Tasks Not Completed", "Blockers", "Next Priorities", "Time Spent", "Overall Status", "Notes"];
    // Sections the caller actually said something in. Time Spent is excluded on
    // purpose: it prints either way, so counting it here would mean a worklog
    // with nothing in it but blank hour-rules never looked blank.
    const authored = [
      checklistCompletion.length && ALL[0],
      additionalTasks.length && ALL[1],
      summary && ALL[2],
      filled.notCompleted.length && ALL[3],
      filled.blockers.length && ALL[4],
      filled.nextPriorities.length && ALL[5],
      filled.overallStatus && ALL[7],
      filled.notes.length && ALL[8],
    ].filter(Boolean);
    // With nothing to say anywhere, the renderer falls back to the blank form
    // and prints every section as ruled lines. Report what is on the page.
    const isBlank = !commits.length && !Object.keys(timeSpent).length && !authored.length;
    // Time Spent always prints: blank rules are the section working as intended.
    const withContent = ALL.filter((s) => s === ALL[6] || authored.includes(s));
    const printed = isBlank ? ALL : withContent;
    emit({
      ok: true, kind, path: outPath, absolutePath: full, title,
      commits: commits.length,
      checklistTasks: checklistCompletion.reduce((n, g) => n + g.items.length, 0),
      blankForm: isBlank,
      sections: printed,
      omitted: ALL.filter((t) => !printed.includes(t)),
    });
  }
}

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith("--")) { args[key] = next; i++; }
      else { args[key] = true; }
    } else { args._.push(a); }
  }
  return args;
}

const HELP = `
${C.bold}devlog${C.reset} — interactive developer checklist & worklog (PDF)

${C.bold}FIRST TIME${C.reset}
  The first time you run any command, you're asked for your name and position
  ${C.bold}once${C.reset}. It's saved to your profile, so ${C.cyan}devlog checklist${C.reset} and
  ${C.cyan}devlog worklog${C.reset} never ask again.

${C.bold}USAGE${C.reset}
  devlog <command> [options]

${C.bold}COMMANDS${C.reset}
  ${C.cyan}checklist${C.reset}   Plan before you work — enter your tasks, get a PDF
  ${C.cyan}worklog${C.reset}     Record after you work — get a PDF to fill in
  ${C.cyan}setup${C.reset}       Enter/replace your saved name and position
  ${C.cyan}whoami${C.reset}      Show the saved profile
  ${C.cyan}context${C.reset}     Print this repo's git context + the day's cached checklist
  ${C.cyan}import-checklist${C.reset}  Cache a checklist you wrote elsewhere, so a worklog can use it
  ${C.cyan}history${C.reset}     List the cached checklists devlog can reconcile against
  ${C.cyan}help${C.reset}        Show this help

${C.bold}CHECKLIST → WORKLOG${C.reset}
  Every checklist is cached as JSON under ${C.dim}~/.config/devlog/history/${C.reset}. The worklog
  reads that day's plan back and reconciles each task against it, so section 1
  arrives filled in rather than as blank ruled lines. Rebuild an older worklog
  with ${C.cyan}context --date 2026-07-10${C.reset}.

${C.bold}PROJECT CONTEXT (git)${C.reset}
  Run inside a git repo and devlog uses it automatically:
  ${C.dim}·${C.reset} ${C.cyan}worklog${C.reset} collects today's commits as your record of work
  ${C.dim}·${C.reset} ${C.cyan}checklist${C.reset} suggests tasks from your branch, TODOs, and changes
  ${C.dim}·${C.reset} the project name is pre-filled from the repo
  Use ${C.cyan}--no-git${C.reset} to skip this.

${C.bold}OPTIONS${C.reset}
  --reset              Re-run setup for this command
  --name <name>        Use a different name once (doesn't change your profile)
  --position <role>    Use a different position once
  --no-git             Don't read the git repo for context
  --out <path>         Output .pdf file, or a folder to drop it in
  --force              Overwrite if the file already exists

${C.bold}NON-INTERACTIVE (for agents, scripts, CI)${C.reset}
  Add ${C.cyan}--json${C.reset} to any command and devlog stops asking questions: it takes a
  JSON payload and prints a JSON result. This is how the Claude Code plugin
  drives it. The payload can be inline, ${C.cyan}@a-file.json${C.reset}, or ${C.cyan}-${C.reset} for stdin.

  devlog context [--date YYYY-MM-DD]
  devlog whoami --json
  devlog setup --json '{"surname":"Doe","firstname":"John","position":"Dev"}'
  devlog checklist --json @plan.json
  devlog import-checklist --json @existing-plan.json
  devlog worklog --json @reconciled.json

  Checklist payload keys: project, sprint, tasks[{task,priority}], goals[],
  deliverables[], notes[], name, position, out, force, noGit, date
  Worklog payload keys:   project, sprint, commits[], notes[], name, position,
  out, force, noGit, date, checklistSource, overallStatus,
  checklistCompletion[{group,items[{task,status,evidence}]}],
  additionalTasks / notCompleted / blockers / nextPriorities [{task,reason}],
  timeSpent{planning,development,testing,bugFixes,meetings,total}

  Task status is one of Completed / Partial / Not Done. The summary counts in
  section 3 are derived from those statuses, never taken from the payload.

${C.bold}EXAMPLES${C.reset}
  devlog setup
  devlog checklist
  devlog worklog --out ./sprint-4
`;

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const cmd = (args._[0] || "").toLowerCase();

  // Version first: `devlog --version` parses to an empty command, so checking
  // help before it would swallow the flag and print the help text instead.
  if (args.version || args.v || cmd === "version") { log("devlog 2.4.0"); return; }
  if (!cmd || cmd === "help" || args.help || args.h) { log(HELP); return; }

  // `--json` switches any command to non-interactive JSON in / JSON out.
  const json = "json" in args;

  try {
    if (cmd === "context") runContext(args);
    else if (cmd === "import-checklist") runImportChecklist(args);
    else if (cmd === "history") runHistory();
    else if (cmd === "checklist") json ? await runJsonDocument("checklist", args) : await runChecklist(args);
    else if (cmd === "worklog") json ? await runJsonDocument("worklog", args) : await runWorklog(args);
    else if (cmd === "setup" || cmd === "init") {
      if (json) { runJsonSetup(args); return; }
      const rl = makeRL();
      try { await runSetup(rl); } finally { rl.close(); }
    }
    else if (cmd === "whoami" || cmd === "profile") json ? runJsonWhoami() : await runWhoami();
    else {
      log(`${C.red}Unknown command:${C.reset} ${cmd}`);
      log(`Run ${C.cyan}devlog help${C.reset} to see available commands.`);
      process.exit(1);
    }
  } catch (err) {
    if (json) fail(err.message);
    log(`\n${C.red}Error:${C.reset} ${err.message}`);
    process.exit(1);
  }
}

main();
