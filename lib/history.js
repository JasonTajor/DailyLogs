import { join } from "node:path";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { configDir } from "./config.js";

// Checklists are cached as JSON next to the profile so a later worklog can
// reconcile against the plan the developer actually wrote that morning. The
// PDF is a rendering; this is the data. One file per project per day:
//
//   ~/.config/devlog/history/2026-07-10__papa-burger.json
//
// A worklog with no cached checklist has nothing to fill section 1 with, which
// is how every section ends up as blank ruled lines.

function historyDir() {
  return join(configDir(), "history");
}

function slug(project) {
  return (project || "unknown")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "unknown";
}

function fileFor(date, project) {
  return join(historyDir(), `${date}__${slug(project)}.json`);
}

// Flatten a grouped or flat task list into the shape the worklog reconciles
// against. Both `[{task, priority}]` and `[{group, items:[…]}]` are accepted.
export function normalizeChecklistTasks(input) {
  const out = [];
  for (const entry of Array.isArray(input) ? input : []) {
    if (!entry) continue;
    if (Array.isArray(entry.items)) {
      for (const it of entry.items) {
        const task = typeof it === "string" ? it : it && it.task;
        if (!task) continue;
        out.push({
          task: String(task).trim(),
          group: String(entry.group || "").trim(),
          priority: (typeof it === "object" && it.priority) || "",
        });
      }
      continue;
    }
    const task = typeof entry === "string" ? entry : entry.task;
    if (!task) continue;
    out.push({
      task: String(task).trim(),
      group: String(entry.group || "").trim(),
      priority: entry.priority || "",
    });
  }
  return out.filter((t) => t.task);
}

export function saveChecklist(date, project, data) {
  const dir = historyDir();
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  const record = {
    date,
    project: project || "",
    savedAt: new Date().toISOString(),
    tasks: normalizeChecklistTasks(data.tasks),
    goals: data.goals || [],
    deliverables: data.deliverables || [],
    notes: data.notes || [],
    sprint: data.sprint || "",
    source: data.source || "devlog checklist",
  };
  const path = fileFor(date, project);
  writeFileSync(path, JSON.stringify(record, null, 2) + "\n", "utf8");
  return path;
}

// A known project demands an exact match. Attaching one project's plan to
// another project's worklog because they share a date would be worse than
// finding nothing — the caller can ask for the right one, but it cannot
// notice a plausible wrong one.
//
// Outside a git repo there is no project to match on, so a same-day checklist
// is the best available answer.
export function loadChecklist(date, project) {
  const exact = fileFor(date, project);
  if (existsSync(exact)) return readRecord(exact);
  if (project) return null;

  const dir = historyDir();
  if (!existsSync(dir)) return null;
  const match = readdirSync(dir).find((f) => f.startsWith(`${date}__`) && f.endsWith(".json"));
  return match ? readRecord(join(dir, match)) : null;
}

function readRecord(path) {
  try {
    const rec = JSON.parse(readFileSync(path, "utf8"));
    if (rec && typeof rec === "object") return { ...rec, cachedAt: path };
  } catch {
    /* corrupt or unreadable — treat as absent */
  }
  return null;
}

export function listChecklists() {
  const dir = historyDir();
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .map((f) => {
      const rec = readRecord(join(dir, f));
      return rec && { date: rec.date, project: rec.project, tasks: rec.tasks.length, path: join(dir, f) };
    })
    .filter(Boolean)
    .sort((a, b) => b.date.localeCompare(a.date));
}
