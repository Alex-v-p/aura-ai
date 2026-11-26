// PostToolUse hook: format the file Claude just edited or wrote.
// Python files get `uv run ruff format`; files under frontend/ get the frontend's Prettier.
// Never blocks: formatting problems are left for `node scripts/check-changed.mjs` and CI.

import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";

let input = {};
try {
  input = JSON.parse(readFileSync(0, "utf8"));
} catch {
  process.exit(0);
}
const file = input.tool_input?.file_path;
if (!file) process.exit(0);

// In a worktree, `cwd` is the worktree root while CLAUDE_PROJECT_DIR stays at the main checkout.
const projectDir = process.env.CLAUDE_PROJECT_DIR ?? process.cwd();
const workDir = input.cwd ?? projectDir;
const absolute = resolve(workDir, file);
const quiet = { cwd: workDir, stdio: "ignore", timeout: 30000, shell: process.platform === "win32" };

if (/\.pyi?$/.test(absolute)) {
  spawnSync("uv", ["run", "--quiet", "ruff", "format", "--quiet", absolute], quiet);
  process.exit(0);
}

// Frontend files: Prettier from the worktree's frontend/ first, else the main checkout's.
const inFrontend = (root) => !relative(join(root, "frontend"), absolute).startsWith("..");
const root = [workDir, projectDir].find(inFrontend);
if (!root) process.exit(0);
let prettier;
for (const dir of [join(workDir, "frontend"), join(projectDir, "frontend")]) {
  if (!existsSync(join(dir, "package.json"))) continue;
  try {
    prettier = createRequire(join(dir, "package.json")).resolve("prettier/bin/prettier.cjs");
    break;
  } catch {}
}
if (!prettier) process.exit(0); // dependencies not installed yet

// --ignore-unknown skips files Prettier can't parse; .prettierignore is honoured from frontend/.
spawnSync(process.execPath, [prettier, "--write", "--ignore-unknown", "--log-level", "silent", absolute], {
  ...quiet,
  cwd: join(root, "frontend"),
  shell: false,
});
