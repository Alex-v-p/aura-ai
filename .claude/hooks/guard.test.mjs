// Tests for the guard hook: `node --test .claude/hooks/guard.test.mjs` (also run by
// `node scripts/check-changed.mjs` when .claude/hooks/ changed). The rules are tested through `check`;
// one test runs the hook itself for the exit code Claude Code reads.
import assert from "node:assert/strict";
import { execSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

// The guard runs gitleaks (scripts/gitleaks.mjs) on commit, push and `gh pr create`. These tests swap
// the script for stubs, one per outcome. Exit 1 is "leaks found", 2 is "could not run".
const stubs = mkdtempSync(join(tmpdir(), "gitleaks-stub-"));
after(() => rmSync(stubs, { recursive: true, force: true }));
const stub = (name, code) => {
  const file = join(stubs, name);
  writeFileSync(file, code);
  return file;
};
const CLEAN_SCAN = stub("clean.mjs", "process.exit(0);");
const LEAKY_SCAN = stub("leaky.mjs", 'console.log("RuleID: generic-api-key"); process.exit(1);');
const MISSING_SCAN = stub("missing.mjs", 'console.error("gitleaks is not installed"); process.exit(2);');
const LEAKY_UNSTAGED = stub("unstaged.mjs", 'process.exit(process.argv[2] === "unstaged" ? 1 : 0);');
process.env.GUARD_GITLEAKS_SCRIPT = CLEAN_SCAN;
const { check } = await import("./guard.mjs");

// A throwaway repository so branch-dependent rules don't depend on this checkout's branch.
const repo = (branch) => {
  const dir = mkdtempSync(join(tmpdir(), "guard-repo-"));
  execSync(`git init -q -b ${branch}`, { cwd: dir });
  after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const onFeature = repo("feature/x");
const onDev = repo("dev");
const onMain = repo("main");

const BLOCK = "block";
const ALLOW = "allow";
const shells = ["Bash", "PowerShell"];
const decide = (tool_name, tool_input, cwd = onFeature, options) =>
  check({ tool_name, tool_input, cwd }, options)?.decision ?? ALLOW;
const commands = (list, expected, cwd = onFeature) => {
  for (const tool of shells)
    for (const command of list) assert.equal(decide(tool, { command }, cwd), expected, `${tool}: ${command}`);
};
const withScan = (script, fn) => {
  process.env.GUARD_GITLEAKS_SCRIPT = script;
  try {
    fn();
  } finally {
    process.env.GUARD_GITLEAKS_SCRIPT = CLEAN_SCAN;
  }
};

test("the hook blocks with exit code 2 and allows silently", () => {
  const guard = fileURLToPath(new URL("./guard.mjs", import.meta.url));
  const hook = (tool_name, tool_input) =>
    spawnSync(process.execPath, [guard], { input: JSON.stringify({ tool_name, tool_input }), encoding: "utf8" });
  const blocked = hook("PowerShell", { command: "Get-Content .env" });
  assert.equal(blocked.status, 2);
  assert.match(blocked.stderr, /never read/);
  const allowed = hook("Read", { file_path: "README.md" });
  assert.deepEqual([allowed.status, allowed.stdout], [0, ""]);
});

test("never asks: every decision is block or allow", () => {
  const text = readFileSync(new URL("./guard.mjs", import.meta.url), "utf8");
  assert.doesNotMatch(text, /permissionDecision/);
});

test("blocks env files and .secrets/ from either shell, allows .env.example", () => {
  commands(
    [
      "cat .env",
      "Get-Content .env.local-http",
      "type frontend\\.env",
      "cp .env /tmp/x",
      "cat .secrets/aura-nats-password",
      "Get-ChildItem .secrets",
      "ls .secrets/",
      "printenv",
      "env",
      "Get-ChildItem env:",
      "echo $env:AURA_API_KEY",
      "echo ${OIDC_CLIENT_SECRET}",
    ],
    BLOCK,
  );
  commands(["cat .env.example", "Get-Content .env.example", "uv run pytest services/aura-core/tests"], ALLOW);
});

test("allows reading only the two local test-login passwords", () => {
  const stack = "C:\\Users\\someone\\aura-ai\\.claude\\worktrees\\stack\\.secrets";
  commands(
    [
      `Get-Content "${stack}\\authentik-owner-password"`,
      `Get-Content ${stack}\\test-user-password`,
      "cat .secrets/test-user-password",
    ],
    ALLOW,
  );
  assert.equal(decide("Read", { file_path: `${stack}\\authentik-owner-password` }), ALLOW);
  assert.equal(decide("Read", { file_path: `${stack}\\test-user-password` }), ALLOW);
  assert.equal(decide("Read", { file_path: `${stack}\\authentik-secret-key` }), BLOCK);
  assert.equal(decide("Read", { file_path: ".secrets/aura-oidc-client-secret" }), BLOCK);
  assert.equal(decide("Write", { file_path: ".secrets/test-user-password" }), BLOCK);
  commands([`Get-Content ${stack}\\test-user-password; Get-Content ${stack}\\aura-valkey-password`], BLOCK);
});

test("blocks file tools on env files and .secrets/", () => {
  for (const tool of ["Read", "Edit", "Write", "MultiEdit"]) {
    assert.equal(decide(tool, { file_path: ".env" }), BLOCK, tool);
    assert.equal(decide(tool, { file_path: "deploy/.env.local-http" }), BLOCK, tool);
    assert.equal(decide(tool, { file_path: ".env.example" }), ALLOW, tool);
  }
  assert.equal(decide("Grep", { pattern: "KEY", path: ".secrets" }), BLOCK);
  assert.equal(decide("Grep", { pattern: "KEY", glob: "**/.env*" }), BLOCK);
  assert.equal(decide("Glob", { pattern: ".secrets/*" }), BLOCK);
  assert.equal(decide("Glob", { pattern: "**/*.py" }), ALLOW);
  commands(["git add -f .env", "git add --force .secrets", "git add -Af"], BLOCK);
  commands(["git add services/aura-core/src/x.py"], ALLOW);
});

test("blocks edits to protected evaluation baselines and thresholds", () => {
  for (const file of [
    "evaluations/golden-results/research.json",
    "evaluations/research/baselines/v1.json",
    "evaluations/research/quality-baseline.yaml",
    "evaluations/research/acceptance-thresholds.yaml",
  ]) {
    assert.equal(decide("Edit", { file_path: file }), BLOCK, file);
    assert.equal(decide("Write", { file_path: file.replace(/\//g, "\\") }), BLOCK, file);
  }
  assert.equal(decide("Edit", { file_path: "evaluations/research/cases.yaml" }), ALLOW);
  assert.equal(decide("Read", { file_path: "evaluations/golden-results/research.json" }), ALLOW);
  commands(
    ["echo x > evaluations/golden-results/a.json", "sed -i s/0.8/0.5/ evaluations/research/acceptance-thresholds.yaml"],
    BLOCK,
  );
  commands(["cat evaluations/research/acceptance-thresholds.yaml"], ALLOW);
});

test("blocks hand edits of lock files and of the permission settings", () => {
  for (const file of ["uv.lock", "frontend/pnpm-lock.yaml", ".claude/settings.json", ".claude/settings.local.json"])
    assert.equal(decide("Edit", { file_path: file }), BLOCK, file);
  commands(["echo {} > .claude/settings.json", "Set-Content .claude\\settings.local.json '{}'"], BLOCK);
  commands(["cat .claude/settings.json"], ALLOW);
});

test("blocks destructive git and filesystem commands", () => {
  commands(
    ["git reset --hard", "git reset --hard HEAD~1", "git clean -fd", "git clean -ffdx", "rm -rf /", "rm -rf ..", "rm -fr ."],
    BLOCK,
  );
  commands(["git reset HEAD file.py", "git reset --soft origin/dev", "git clean -n", "rm -rf frontend/dist"], ALLOW);
  commands(["terraform apply", "kubectl delete pod aura", "ansible-playbook site.yml"], BLOCK);
  commands(["terraform plan", "kubectl get pods"], ALLOW);
});

test("commits: blocks on main/dev and skipped hooks, allows on a work branch", () => {
  commands(['git commit -m "feat: x"', "git merge feature/x"], BLOCK, onDev);
  commands(['git commit -m "feat: x"'], BLOCK, onMain);
  commands(['git commit -m "feat: x"', "git merge feature/overnight-redesign"], ALLOW, onFeature);
  commands(['git commit --no-verify -m "x"', 'git commit -n -m "x"', 'git -c core.hooksPath=/dev/null commit -m "x"'], BLOCK);
  // `git -C <dir>` and a leading `cd` decide which checkout's branch counts.
  commands([`git -C "${onDev}" commit -m x`, `cd "${onDev}" && git commit -m x`], BLOCK, onFeature);
});

test("commits: blocks when gitleaks finds leaks, allows when it cannot run", () => {
  withScan(LEAKY_SCAN, () => commands(['git commit -m "feat: x"'], BLOCK));
  withScan(LEAKY_UNSTAGED, () => {
    commands(['git commit -m "feat: x"'], ALLOW);
    commands(['git add -u && git commit -m "feat: x"', 'git commit -am "feat: x"'], BLOCK);
  });
  withScan(MISSING_SCAN, () => commands(['git commit -m "feat: x"'], ALLOW));
});

test("pushes: work branches allowed, main/dev and force pushes blocked", () => {
  commands(
    [
      "git push -u origin feature/overnight-redesign",
      "git push -u origin claude/phase0-claude-setup",
      "git push origin feature/main-menu",
      "git push",
    ],
    ALLOW,
  );
  commands(
    [
      "git push origin main",
      "git push origin dev",
      "git push origin HEAD:dev",
      "git push origin feature/x:refs/heads/main",
      "git push --force origin feature/x",
      "git push -f origin feature/x",
      "git push --force-with-lease origin feature/x",
      "git push origin +feature/x",
      "git push --all",
      "git push --mirror",
    ],
    BLOCK,
  );
  commands(["git push"], BLOCK, onDev);
  withScan(LEAKY_SCAN, () => commands(["git push -u origin feature/x", "gh pr create --base dev --fill"], BLOCK));
  withScan(MISSING_SCAN, () => commands(["git push -u origin feature/x", "gh pr create --base dev --fill"], ALLOW));
  commands(['gh pr create --base dev --title "feat: x" --body "y"'], ALLOW);
});

test("gh pr merge: blocked into main/dev or when the base is unknown, allowed into other branches", () => {
  const base = (b) => ({ lookupPrBase: () => b });
  for (const tool of shells) {
    assert.equal(decide(tool, { command: "gh pr merge 12 --squash" }, onFeature, base("dev")), BLOCK);
    assert.equal(decide(tool, { command: "gh pr merge 12 --merge" }, onFeature, base("main")), BLOCK);
    assert.equal(decide(tool, { command: "gh pr merge 12" }, onFeature, base("")), BLOCK);
    assert.equal(decide(tool, { command: "gh pr merge 12 --admin" }, onFeature, base("feature/x")), BLOCK);
    assert.equal(decide(tool, { command: "gh pr merge 12 --squash" }, onFeature, base("feature/overnight-redesign")), ALLOW);
  }
  commands(["gh api repos/o/r/pulls/3/merge -X PUT"], BLOCK);
});

test("leaves everyday commands alone", () => {
  commands(
    [
      "git status",
      "git diff --cached",
      "git log --oneline -5",
      "git fetch origin",
      "git worktree add .claude/worktrees/x -b claude/x origin/dev",
      "uv run ruff check services/aura-core",
      "uv run ruff format services/aura-core/src/aura_core/x.py",
      "uv run pytest services/aura-core/tests/unit",
      "uv run python tooling/architecture/validate-repository-shape.py",
      "pnpm exec vitest run libs/x",
      "NX_DAEMON=false pnpm nx lint aura-web --parallel=2",
      "docker compose up -d",
      "docker compose ps",
      "node scripts/wt.mjs new my-slice",
      "node scripts/check-changed.mjs",
    ],
    ALLOW,
  );
});
