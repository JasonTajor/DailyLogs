import { execFileSync } from "node:child_process";
import { basename } from "node:path";

const SEP = "\u001f"; // unit separator, safe field delimiter
const MAIN_BRANCHES = new Set(["main", "master", "develop", "dev", "trunk"]);

function git(args, cwd) {
  try {
    return execFileSync("git", args.filter(Boolean), {
      cwd,
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 5000,
      maxBuffer: 8 * 1024 * 1024,
      encoding: "utf8",
    }).replace(/\n$/, "");
  } catch {
    return null;
  }
}

export function isRepo(cwd) {
  return git(["rev-parse", "--is-inside-work-tree"], cwd) === "true";
}

function repoName(cwd) {
  const top = git(["rev-parse", "--show-toplevel"], cwd);
  if (top) return basename(top);
  const remote = git(["config", "--get", "remote.origin.url"], cwd);
  if (remote) return basename(remote.replace(/\.git$/, ""));
  return "";
}

function currentBranch(cwd) {
  const b = git(["rev-parse", "--abbrev-ref", "HEAD"], cwd);
  return b && b !== "HEAD" ? b : "";
}

function userEmail(cwd) {
  return git(["config", "user.email"], cwd) || "";
}

function parseCommits(raw) {
  if (!raw) return [];
  return raw.split("\n").filter(Boolean).map((line) => {
    const [hash, subject, when] = line.split(SEP);
    return { hash, subject: (subject || "").trim(), when: (when || "").trim() };
  });
}

function commitsSince(cwd, since, email) {
  const raw = git([
    "log", "--all", `--since=${since}`,
    email ? `--author=${email}` : null,
    "--date=format:%H:%M", `--pretty=%h${SEP}%s${SEP}%ad`,
  ], cwd);
  return parseCommits(raw);
}

function recentCommits(cwd, email, n = 5) {
  const raw = git([
    "log", email ? `--author=${email}` : null,
    "--date=format:%b %d %H:%M", `--pretty=%h${SEP}%s${SEP}%ad`, `-n${n}`,
  ], cwd);
  return parseCommits(raw);
}

function recentBranches(cwd) {
  const raw = git([
    "for-each-ref", "--sort=-committerdate", "refs/heads",
    `--format=%(refname:short)${SEP}%(committerdate:relative)`,
  ], cwd);
  if (!raw) return [];
  return raw.split("\n").filter(Boolean).map((line) => {
    const [name, rel] = line.split(SEP);
    return { name, rel };
  });
}

function workingChanges(cwd) {
  const raw = git(["status", "--porcelain"], cwd);
  if (!raw) return 0;
  return raw.split("\n").filter(Boolean).length;
}

function cleanTodo(text) {
  return text
    .replace(/^[\s>*#/<!-]+/, "")           // leading comment markers
    .replace(/\b(TODO|FIXME|HACK|XXX)\b[:\-\s]*/i, "")
    .trim()
    .slice(0, 90);
}

function todos(cwd, cap = 6) {
  const raw = git(["grep", "-nI", "-E", "TODO|FIXME|HACK|XXX"], cwd);
  if (!raw) return [];
  const out = [];
  for (const line of raw.split("\n")) {
    const m = line.match(/^(.*?):(\d+):(.*)$/);
    if (!m) continue;
    const text = cleanTodo(m[3]);
    if (!text) continue;
    out.push({ file: m[1], line: m[2], text });
    if (out.length >= cap) break;
  }
  return out;
}

// Gather everything once, guarding every step.
export function gatherContext(cwd = process.cwd()) {
  if (!isRepo(cwd)) return { repo: false };
  const email = userEmail(cwd);
  const branch = currentBranch(cwd);
  let commits = commitsSince(cwd, "midnight", email);
  let commitsAreToday = true;
  let recent = [];
  if (commits.length === 0) {
    commitsAreToday = false;
    recent = recentCommits(cwd, email, 5);
  }
  return {
    repo: true,
    name: repoName(cwd),
    branch,
    email,
    commits,
    commitsAreToday,
    recent,
    branches: recentBranches(cwd),
    changes: workingChanges(cwd),
    todos: todos(cwd),
  };
}

// Turn raw context into suggested checklist tasks.
export function buildSuggestions(ctx) {
  if (!ctx || !ctx.repo) return [];
  const out = [];
  if (ctx.changes > 0) {
    out.push({
      task: `Commit or finish ${ctx.changes} uncommitted change${ctx.changes > 1 ? "s" : ""}`,
      priority: "High",
    });
  }
  if (ctx.branch && !MAIN_BRANCHES.has(ctx.branch)) {
    out.push({ task: `Continue work on branch "${ctx.branch}"`, priority: "High" });
  }
  const others = (ctx.branches || [])
    .filter((b) => b.name !== ctx.branch && !MAIN_BRANCHES.has(b.name))
    .slice(0, 3);
  for (const b of others) {
    out.push({ task: `Wrap up branch "${b.name}" (last commit ${b.rel})`, priority: "Medium" });
  }
  for (const t of (ctx.todos || []).slice(0, 4)) {
    out.push({ task: `Address TODO: ${t.text} (${t.file}:${t.line})`, priority: "Low" });
  }
  return out;
}

// Format commits as plain strings for the worklog PDF.
export function commitLines(ctx) {
  const list = ctx.commits && ctx.commits.length ? ctx.commits : (ctx.recent || []);
  return list.map((c) => `${c.subject}  (${c.hash}${c.when ? ", " + c.when : ""})`);
}
