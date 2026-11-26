// PreToolUse hook: block the few actions the repository rules forbid outright. There are no "ask"
// rules: a run in bypass/auto mode is never interrupted, and anything not blocked here is left to the
// permission mode. Bash and PowerShell get the same command rules; Read, Grep, Glob and the edit tools
// get the file rules. A block exits 2 and shows the reason to Claude.
// Tests: `node --test .claude/hooks/guard.test.mjs`.

import { execSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

// --- Secrets -------------------------------------------------------------------------------
// `.env*` files and `.secrets/` hold the local stack's keys and passwords. Claude never reads,
// searches, prints, copies or edits them. Exceptions: `.env.example` (placeholders) and the two
// local test-login passwords, which agents may read to sign in to the local stack.
const ENV_FILE = /(^|[\s"'`=:(<>|;&/\\])\.env(?!\.example\b)(\.[\w-]+)?(?![\w-])/;
const TEST_LOGIN_FILES = ["authentik-owner-password", "test-user-password"];
const SECRETS_DIR = /(^|[\s"'`=:(<>|;&/\\])\.secrets([\\/]([\w.-]*))?/g;
const isEnvFile = (path) => {
  const name = path.split(/[\\/]/).pop() ?? "";
  return /^\.env(\..+)?$/.test(name) && !/\.env\.example$/.test(name);
};
/** Whether `text` names `.secrets/` (the folder or a file in it) other than the two test logins. */
const touchesSecrets = (text, { allowTestLogins }) => {
  for (const match of text.matchAll(SECRETS_DIR)) {
    const file = match[3] ?? "";
    if (!(allowTestLogins && TEST_LOGIN_FILES.includes(file))) return true;
  }
  return false;
};
const SECRET_REASON =
  "Env files, .secrets/ and environment values are never read, searched, printed, copied or edited. Use .env.example for variable names. Only .secrets/authentik-owner-password and .secrets/test-user-password (local test logins) may be read.";
// Commands that print the environment or a secret variable.
const ENV_DUMP = [
  /(^|[;&|(]\s*)(printenv|env|set|export\s+-p|declare\s+-x)\s*($|[|;&>)])/,
  /\bprintenv\b/,
  /\b(Get-ChildItem|gci|dir|ls|Get-Item)\s+env:/i,
  /\$env:\w*(KEY|SECRET|TOKEN|PASS)/i,
  /\$\{?\w*(API_KEY|SECRET|TOKEN|PASSWORD)\w*\}?/,
  /\b(console\.log|JSON\.stringify|print)\s*\(\s*process\.env\s*\)/,
  /\/proc\/(self|\d+)\/environ/,
];

// --- Permission settings -------------------------------------------------------------------
// Alex picks the permission mode when starting a run; agents never change permissions or hooks.
const SETTINGS = /\.claude[\\/]settings(\.local)?\.json/;
const WRITE_VERB =
  /(>|\b(Set-Content|Add-Content|Out-File|Clear-Content|Copy-Item|Move-Item|Remove-Item|Rename-Item|New-Item|tee|cp|mv|rm|del|sed\s+-i|perl\s+-i|writeFileSync|writeFile|WriteAllText|truncate)\b|\bgit\s+(checkout|restore|apply|stash|rm|mv)\b)/i;
const SETTINGS_REASON =
  "Agents don't edit .claude/settings.json or .claude/settings.local.json (permissions and hooks). Report the change you need; Alex makes it.";

// --- Protected evaluation baselines ----------------------------------------------------------
// Golden results, baselines and thresholds only change by an owner decision, never to make a check pass.
const PROTECTED_EVAL = [
  /(^|\/)evaluations\/golden-results\//,
  /(^|\/)evaluations\/(.+\/)?baselines\//,
  /(^|\/)evaluations\/(.+\/)?[^/]*baseline[^/]*\.ya?ml$/,
  /(^|\/)evaluations\/(.+\/)?[^/]*threshold[^/]*\.ya?ml$/,
];
const isProtectedEval = (path) => PROTECTED_EVAL.some((re) => re.test(path.replace(/\\/g, "/")));
const PROTECTED_EVAL_IN_CMD =
  /evaluations[\\/](golden-results[\\/]|(\S+[\\/])?baselines[\\/]|(\S+[\\/])?[^\s/\\]*(baseline|threshold)[^\s/\\]*\.ya?ml)/;
const EVAL_REASON =
  "evaluations/golden-results/**, evaluations/**/baselines/** and evaluation baseline/threshold YAML are protected: they change only by an owner decision, never to make a check pass. Report the mismatch instead.";

const GENERATED = {
  "uv.lock": "Change Python dependencies with `uv add` / `uv lock` instead.",
  "pnpm-lock.yaml": "Change frontend dependencies with `pnpm add` in frontend/ instead.",
};

// --- Git -----------------------------------------------------------------------------------
// `git` with any global options (`-c key=value`, `-C <dir>`, `--no-pager`) before the subcommand.
const GIT = String.raw`\bgit(?:\s+(?:-c\s+\S+|-C\s+(?:"[^"]*"|'[^']*'|\S+)|--?[\w-]+(?:=\S+)?))*\s+`;
const PROTECTED_BRANCHES = ["main", "dev"];
const unquote = (s) => s.replace(/^["']|["']$/g, "");

/**
 * The folder a git command runs in: `git -C <dir>`, else a leading `cd <dir>` / `Set-Location <dir>`
 * (how agents work in a worktree while the session stays elsewhere), else the session's.
 */
function commandDir(command, cwd) {
  const gitC = command.match(/\bgit\s+(?:-c\s+\S+\s+)*-C\s+("[^"]*"|'[^']*'|\S+)/);
  const cd = command.match(/(?:^|[;&|]\s*)(?:cd|Set-Location|sl|pushd)\s+(?:-Path\s+)?("[^"]*"|'[^']*'|[^\s;&|]+)/i);
  const dir = unquote((gitC ?? cd)?.[1] ?? "");
  return dir ? resolve(cwd ?? ".", dir.replace(/^\/([a-z])\//i, "$1:/")) : cwd;
}
const currentBranch = (dir) => {
  try {
    return execSync("git branch --show-current", { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "";
  }
};

// --- Secret scan ---------------------------------------------------------------------------
// gitleaks (scripts/gitleaks.mjs) before anything is committed, pushed or opened as a PR.
// Exit codes: 0 clean, 1 leaks, anything else = the scan could not run (gitleaks not installed).
// The tests swap in a stub script through GUARD_GITLEAKS_SCRIPT.
const GITLEAKS = fileURLToPath(new URL("../../scripts/gitleaks.mjs", import.meta.url));
const SCAN_LEAKS = 1;
const ANSI = new RegExp(String.raw`\u001b\[[0-9;]*m`, "g");
function scan(mode, cwd) {
  const r = spawnSync(process.execPath, [process.env.GUARD_GITLEAKS_SCRIPT ?? GITLEAKS, mode], { cwd, encoding: "utf8" });
  const output = `${r.stdout ?? ""}${r.stderr ?? ""}`.replace(ANSI, "").trim().slice(-6000);
  return { status: r.status, output };
}
const LEAK_HELP = `What to do:
- A real secret (key, token, password): take it out of the files and out of every unpushed commit
  (\`git commit --amend\`, or \`git reset --soft <base branch>\` and commit again; nothing was pushed, so no
  force-push is needed). Never repeat the value anywhere.
- A made-up test value: prefer an obviously fake, low-entropy one ("test-password", "x".repeat(32)).
  If it must look real, end that line with a \`gitleaks:allow\` comment and mention it in the PR description.`;

/** Base branch of the PR a `gh pr merge` targets, or "" when it cannot be determined. */
function prBase(command, cwd) {
  const args = command.match(/\bgh\s+pr\s+merge\b((?:\s+(?!-)[^\s;&|]+)?)/)?.[1]?.trim() ?? "";
  try {
    return execSync(`gh pr view ${args} --json baseRefName -q .baseRefName`, {
      cwd,
      encoding: "utf8",
      timeout: 15000,
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "";
  }
}

/** The guard's answer to one tool call: `{ decision: "block", reason }`, or null to allow. */
export function check(input, { lookupPrBase = prBase } = {}) {
  const { tool_name: tool, cwd } = input;
  const toolInput = input.tool_input ?? {};
  const block = (reason) => ({ decision: "block", reason });
  const shell = tool === "Bash" || tool === "PowerShell";
  const cmd = shell ? (toolInput.command ?? "") : "";
  const filePath = (toolInput.file_path ?? toolInput.notebook_path ?? "").replace(/\\/g, "/");
  const editTool = ["Edit", "Write", "MultiEdit", "NotebookEdit"].includes(tool);

  // Secrets.
  if (shell) {
    if (ENV_FILE.test(cmd) || touchesSecrets(cmd, { allowTestLogins: true }) || ENV_DUMP.some((re) => re.test(cmd)))
      return block(SECRET_REASON);
    // A forced add bypasses .gitignore, the one thing keeping env files and .secrets/ out of commits.
    if (new RegExp(`${GIT}add\\b[^;&|]*\\s(-f|--force|-[a-zA-Z]*f[a-zA-Z]*)(\\s|$)`).test(cmd))
      return block("git add --force bypasses .gitignore (env files, .secrets/); stage tracked paths by name instead.");
  }
  if (tool === "Read" && (isEnvFile(filePath) || touchesSecrets(filePath, { allowTestLogins: true })))
    return block(SECRET_REASON);
  if (editTool && (isEnvFile(filePath) || touchesSecrets(filePath, { allowTestLogins: false }))) return block(SECRET_REASON);
  if (tool === "Grep" || tool === "Glob") {
    const { path = "", glob = "", pattern = "" } = toolInput;
    const targets = tool === "Glob" ? [path, pattern] : [path, glob];
    if (targets.some((t) => isEnvFile(t) || ENV_FILE.test(t) || touchesSecrets(t, { allowTestLogins: false })))
      return block(SECRET_REASON);
  }

  // Files agents never edit.
  if (editTool && isProtectedEval(filePath)) return block(EVAL_REASON);
  if (editTool && GENERATED[filePath.split("/").pop()]) {
    const name = filePath.split("/").pop();
    return block(`${name} is generated; don't edit it by hand. ${GENERATED[name]}`);
  }
  if (editTool && SETTINGS.test(filePath)) return block(SETTINGS_REASON);
  if (!shell) return null;
  if (SETTINGS.test(cmd) && WRITE_VERB.test(cmd)) return block(SETTINGS_REASON);
  if (PROTECTED_EVAL_IN_CMD.test(cmd) && WRITE_VERB.test(cmd)) return block(EVAL_REASON);

  // Destructive git and filesystem operations (inspect and use a recoverable, targeted operation).
  if (new RegExp(`${GIT}reset\\b[^;&|]*--hard\\b`).test(cmd))
    return block("git reset --hard discards work. Inspect the diff and use a targeted, recoverable operation.");
  if (new RegExp(`${GIT}clean\\b[^;&|]*\\s-[a-zA-Z]*f`).test(cmd))
    return block("git clean -f deletes untracked work irreversibly. Remove only the validated paths by name.");
  if (/\brm\s+(-[a-zA-Z]*r[a-zA-Z]*f|-[a-zA-Z]*f[a-zA-Z]*r)[a-zA-Z]*\s+(\/|\.\.|~|\*|\.)(\s|$|\/\s|\/\*)/.test(cmd))
    return block("Broad recursive deletion is not allowed. Delete an explicit, validated child path.");
  if (/\b(terraform|tofu)\s+(apply|destroy)\b|\bkubectl\s+(apply|delete|replace|patch)\b|\bansible-playbook\b/.test(cmd))
    return block("This changes remote infrastructure. Agents don't run it; report the plan instead.");

  // Commits.
  if (new RegExp(`${GIT}(commit|merge|cherry-pick|revert)\\b`).test(cmd)) {
    if (/\bcore\.hooksPath\b|\s--no-verify\b|\scommit\b[^;&|]*\s-n(\s|$)/.test(cmd))
      return block("Don't bypass git hooks; fix what they flag instead.");
    const branch = currentBranch(commandDir(cmd, cwd));
    if (PROTECTED_BRANCHES.includes(branch))
      return block(`Never commit or merge directly on ${branch}. Create a work branch first (conventional-branch skill).`);
  }
  if (new RegExp(`${GIT}commit\\b`).test(cmd)) {
    // The hook runs before the command, so a `git add` in the same command or `commit -a` has not staged
    // its files yet: scan the unstaged tracked changes too.
    const stagesToo =
      new RegExp(`${GIT}add\\b`).test(cmd) || /\scommit\b[^;&|]*\s(--all|-[a-zA-Z]*a[a-zA-Z]*)(\s|$)/.test(cmd);
    for (const mode of stagesToo ? ["staged", "unstaged"] : ["staged"]) {
      const { status, output } = scan(mode, commandDir(cmd, cwd));
      if (status === SCAN_LEAKS)
        return block(`gitleaks found possible secrets in the ${mode} changes. Nothing was committed.\n\n${output}\n\n${LEAK_HELP}`);
    }
  }

  // Pushes.
  if (new RegExp(`${GIT}push\\b`).test(cmd)) {
    if (/\s(-f|--force)(\s|$)|--force-with-lease|--force-if-includes|\s\+\S/.test(cmd))
      return block("Force-pushing is not allowed in this repo.");
    if (new RegExp(`${GIT}push\\b.*\\s(\\S+:)?(refs/heads/)?(${PROTECTED_BRANCHES.join("|")})(\\s|$)`).test(cmd))
      return block("main and dev only change through a PR. Push your work branch and open a PR into dev.");
    if (/\s--(all|mirror)\b/.test(cmd)) return block("Push one work branch by name, not --all or --mirror.");
    const branch = currentBranch(commandDir(cmd, cwd));
    const namesBranch = new RegExp(`${GIT}push\\b(\\s+-[-\\w]+)*\\s+\\S+\\s+\\S`).test(cmd);
    if (!namesBranch && PROTECTED_BRANCHES.includes(branch))
      return block(`You are on ${branch}: main and dev only change through a PR.`);
  }

  // Pushing and opening a PR both publish the branch's commits: scan them first. A scan that cannot
  // run (gitleaks not installed) lets the command through; leaks found always block.
  if (new RegExp(`${GIT}push\\b`).test(cmd) || /\bgh\s+pr\s+create\b/.test(cmd)) {
    const { status, output } = scan("branch", commandDir(cmd, cwd));
    if (status === SCAN_LEAKS)
      return block(`gitleaks found possible secrets in this branch's own commits. Nothing was pushed.\n\n${output}\n\n${LEAK_HELP}`);
  }

  // Merging PRs into the long-lived branches is Alex's call; other bases (e.g. a feature branch) are allowed.
  if (/\bgh\s+pr\s+merge\b/.test(cmd)) {
    if (/--admin\b/.test(cmd)) return block("gh pr merge --admin bypasses branch protection.");
    const base = lookupPrBase(cmd, commandDir(cmd, cwd));
    if (!base) return block("Could not determine this PR's base branch, so it was not merged. Merges into main or dev are Alex's call.");
    if (PROTECTED_BRANCHES.includes(base)) return block(`Merging a PR into ${base} is Alex's call. Leave it open for review.`);
  }
  if (/\bgh\s+api\b[^;&|]*\/(merges|pulls\/\d+\/merge)\b/.test(cmd)) return block("Merge PRs with `gh pr merge`, not the raw API.");
  return null;
}

// Run as the hook (not when the tests import `check`).
if (/[\\/]guard\.mjs$/.test(process.argv[1] ?? "")) {
  let input = {};
  try {
    input = JSON.parse(readFileSync(0, "utf8"));
  } catch {}
  const result = check(input);
  if (result?.decision === "block") {
    process.stderr.write(result.reason);
    process.exit(2);
  }
}
