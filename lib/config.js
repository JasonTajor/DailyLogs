import { homedir } from "node:os";
import { join } from "node:path";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

// Stored at ~/.config/devlog/config.json (honours XDG_CONFIG_HOME if set).
export function configDir() {
  const base = process.env.XDG_CONFIG_HOME || join(homedir(), ".config");
  return join(base, "devlog");
}
export function configPath() {
  return join(configDir(), "config.json");
}

export function loadConfig() {
  try {
    const raw = readFileSync(configPath(), "utf8");
    const cfg = JSON.parse(raw);
    if (cfg && typeof cfg === "object") return cfg;
  } catch {
    /* no config yet, or unreadable — treat as empty */
  }
  return null;
}

export function saveConfig(cfg) {
  const dir = configDir();
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  writeFileSync(configPath(), JSON.stringify(cfg, null, 2) + "\n", "utf8");
  return configPath();
}

export function hasProfile(cfg) {
  return !!(cfg && cfg.surname && cfg.firstname);
}

// Build the name fields the PDF renderer expects from a saved profile.
export function profileHeader(cfg) {
  return {
    surname: cfg.surname,
    firstname: cfg.firstname,
    position: cfg.position || "",
    sortName: `${cfg.surname}, ${cfg.firstname}`,
    display: `${cfg.firstname} ${cfg.surname}`,
  };
}
