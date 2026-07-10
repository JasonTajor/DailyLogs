#!/usr/bin/env node
// Plugin entry point.
//
// A plugin installed from a marketplace arrives as a plain git checkout, so it
// has no node_modules. Rather than make every user run `npm install` by hand,
// resolve pdfkit first and install it into the plugin directory once if it's
// missing. Installing there (not into a shared prefix) matters: Node's ESM
// resolver walks up from lib/pdf.js and ignores NODE_PATH entirely.
//
// After that, hand off to the real CLI with argv untouched.

import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const require = createRequire(join(root, "package.json"));

function resolved() {
  try { require.resolve("pdfkit"); return true; } catch { return false; }
}

function installDeps() {
  // A literal command string, not an args array: on Windows npm is a .cmd and
  // needs a shell, and `shell: true` plus an args array is deprecated (DEP0190).
  // Nothing here is interpolated, so there is nothing to escape.
  const result = spawnSync(
    "npm install --omit=dev --no-audit --no-fund --loglevel=error",
    { cwd: root, stdio: ["ignore", "inherit", "inherit"], shell: true, timeout: 180000 }
  );
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`npm install exited with code ${result.status}`);
}

if (!resolved()) {
  process.stderr.write("devlog: first run — installing dependencies…\n");
  try {
    installDeps();
  } catch (err) {
    console.log(JSON.stringify({
      ok: false,
      error: `Could not install devlog's dependencies: ${err.message}`,
      hint: `Run "npm install --omit=dev" inside ${root}`,
    }, null, 2));
    process.exit(1);
  }
  if (!resolved()) {
    console.log(JSON.stringify({
      ok: false,
      error: "Dependencies installed but pdfkit still cannot be resolved.",
      hint: `Check the install in ${root}`,
    }, null, 2));
    process.exit(1);
  }
}

await import(pathToFileURL(join(root, "bin", "devlog.js")).href);
