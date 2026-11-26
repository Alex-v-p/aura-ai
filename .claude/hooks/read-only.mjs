// PreToolUse hook for the read-only agents (Explore, reviewer, test-runner): they may read, search
// and run checks, but never change files, git state or pull requests. The edit tools are blocked
// outright; shell commands are blocked when they contain a write. Exit code 2 blocks the call.
// Tests: `node --test .claude/hooks/guard.test.mjs` (the read-only section).

import { readFileSync } from "node:fs";

const SHELL_WRITES = [
  // Redirects into a file (not `2>&1`, `>/dev/null`, `>$null`, `> nul`).
  /(^|[^<>&\d])>(?!\s*(&\d|\/dev\/null|\$null|nul\b))/i,
  /\b(Set-Content|Add-Content|Out-File|Clear-Content|Copy-Item|Move-Item|Remove-Item|Rename-Item|New-Item|tee|cp|mv|rm|rmdir|del|erase|ren|copy|move|truncate|dd|ln|touch|chmod|mkdir)\b/i,
  /\bsed\b[^;&|]*\s(-[a-zA-Z]*i|--in-place)/,
  /\bperl\b[^;&|]*\s-[a-zA-Z]*i/,
  /\b(writeFileSync|writeFile|appendFile|WriteAllText|write_text|write_bytes)\b|\bopen\s*\([^)]*,\s*["'][wax+]/,
  /\bgit\b[^;&|]*\s(commit|push|add|checkout|switch|reset|restore|stash|merge|rebase|cherry-pick|revert|apply|am|rm|mv|clean|tag|worktree\s+(add|remove)|branch\s+-[dDmMcC])\b/,
  /\bgh\s+(pr\s+(create|merge|edit|close|reopen|comment|review|ready)|issue\s+(create|edit|close|comment)|release|repo\s+(create|edit|delete)|api\b[^;&|]*(-X|--method)\s*(POST|PUT|PATCH|DELETE))/i,
  /\b(npm|pnpm|yarn|uv|pip)\s+(add|remove|install|uninstall|i|lock|update|upgrade)\b/,
  /\b(prettier\b[^;&|]*--write|ruff\s+(format(?![^;&|]*--(check|diff))|check[^;&|]*--fix))/,
  /\bnode\s+scripts\/wt\.mjs\s+(new|rm)\b/,
];

let input = {};
try {
  input = JSON.parse(readFileSync(0, "utf8"));
} catch {}
const tool = input.tool_name ?? "";
const deny = (reason) => {
  process.stderr.write(`${reason} This agent is read-only: report what should change instead.`);
  process.exit(2);
};

if (["Edit", "Write", "MultiEdit", "NotebookEdit"].includes(tool)) deny(`${tool} is not available.`);
if (tool === "Bash" || tool === "PowerShell") {
  const command = input.tool_input?.command ?? "";
  if (SHELL_WRITES.some((re) => re.test(command))) deny("This command changes files, git state or a pull request.");
}
