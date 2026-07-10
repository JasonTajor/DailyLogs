#!/usr/bin/env node
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import readline from "node:readline";
import { renderChecklist, renderWorklog } from "../lib/pdf.js";
import { loadConfig, saveConfig, hasProfile, profileHeader, configPath } from "../lib/config.js";
import { gatherContext, buildSuggestions, commitLines } from "../lib/gitcontext.js";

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

// Return a header from saved config, running setup the first time only.
async function resolveProfile(rl, args) {
  if (args.reset) return await runSetup(rl);
  let cfg = loadConfig();
  if (!hasProfile(cfg)) {
    log(`${C.yellow}No profile found yet — let's set one up.${C.reset}`);
    cfg = await runSetup(rl);
  }
  // allow one-off overrides without touching the saved profile
  if (args.name && args.name !== true) {
    const dev = args.name.toString().trim();
    if (dev.includes(",")) {
      const [l, ...r] = dev.split(","); cfg = { ...cfg, surname: l.trim(), firstname: r.join(",").trim() };
    } else {
      const parts = dev.split(/\s+/); const last = parts.pop();
      cfg = { ...cfg, surname: last, firstname: parts.join(" ") || last };
    }
  }
  if (args.position && args.position !== true) cfg = { ...cfg, position: args.position };
  return cfg;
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
  ${C.cyan}help${C.reset}        Show this help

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

${C.bold}EXAMPLES${C.reset}
  devlog setup
  devlog checklist
  devlog worklog --out ./sprint-4
`;

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const cmd = (args._[0] || "").toLowerCase();

  if (!cmd || cmd === "help" || args.help || args.h) { log(HELP); return; }
  if (args.version || args.v) { log("devlog 2.2.0"); return; }

  try {
    if (cmd === "checklist") await runChecklist(args);
    else if (cmd === "worklog") await runWorklog(args);
    else if (cmd === "setup" || cmd === "init") {
      const rl = makeRL();
      try { await runSetup(rl); } finally { rl.close(); }
    }
    else if (cmd === "whoami" || cmd === "profile") await runWhoami();
    else {
      log(`${C.red}Unknown command:${C.reset} ${cmd}`);
      log(`Run ${C.cyan}devlog help${C.reset} to see available commands.`);
      process.exit(1);
    }
  } catch (err) {
    log(`\n${C.red}Error:${C.reset} ${err.message}`);
    process.exit(1);
  }
}

main();
