// SessionStart hook: load the workflow that fits where the session runs.
// The Claude Code web app sets CLAUDE_CODE_REMOTE=true and gets the orchestration workflow; a local
// session (desktop app, VS Code, CLI) gets the quick-changes workflow. Both also get the branch and the
// number of changed files, so a session doesn't spend its first tool calls finding that out.
// Never blocks: on any error the session starts without the extra context.

import { execSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

let input = {};
try {
  input = JSON.parse(readFileSync(0, "utf8"));
} catch {}

// In a worktree, `cwd` is the worktree root while CLAUDE_PROJECT_DIR stays at the main checkout.
const dir = input.cwd ?? process.env.CLAUDE_PROJECT_DIR ?? process.cwd();
const remote = process.env.CLAUDE_CODE_REMOTE === "true";
const file = remote ? "orchestration.md" : "quick-changes.md";

const git = (cmd) => {
  try {
    return execSync(`git ${cmd}`, { cwd: dir, encoding: "utf8", timeout: 5000, stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "";
  }
};

let workflow = "";
try {
  workflow = readFileSync(`${dir}/docs/workflows/${file}`, "utf8");
} catch {
  process.exit(0);
}

const branch = git("branch --show-current") || "(detached HEAD)";
const changed = git("status --porcelain").split("\n").filter(Boolean).length;
const state = [
  `Session mode: ${remote ? "web app (orchestration)" : "local (quick changes)"}.`,
  `Branch: ${branch}; ${changed} changed file(s) in the working tree${changed ? " (possibly another session's work: leave them alone)" : ""}.`,
  "Docs: start at the doc map in CLAUDE.md. Architecture rules: docs/architecture/aura-ai-architecture-handover.md and docs/adr/. The envisioned feature catalogue is context, not scope.",
];
// The guard's secret scan lets commits and pushes through when gitleaks cannot run: say so up front.
const scanner = spawnSync(process.execPath, [`${dir}/scripts/gitleaks.mjs`, "--check"], { cwd: dir, timeout: 10000 });
if (scanner.status !== 0)
  state.push(
    "WARNING: gitleaks is not available, so the guard's secret scan is skipped for commits, pushes and PRs. Install it (`winget install gitleaks`) and check staged diffs for secrets yourself until then.",
  );

process.stdout.write(
  JSON.stringify({
    hookSpecificOutput: {
      hookEventName: "SessionStart",
      additionalContext: `${state.join("\n")}\n\n${workflow}`,
    },
  }),
);
