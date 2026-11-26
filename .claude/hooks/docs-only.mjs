// PreToolUse hook for the drift-checker agent: it may only edit Markdown files under docs/ (and the
// CLAUDE.md files), never accepted ADRs, the architecture handover or the history archive.

import { readFileSync } from "node:fs";

let input = {};
try {
  input = JSON.parse(readFileSync(0, "utf8"));
} catch {}
const file = (input.tool_input?.file_path ?? input.tool_input?.notebook_path ?? "").replace(/\\/g, "/");
const lower = file.toLowerCase();
const deny = (reason) => {
  process.stderr.write(reason);
  process.exit(2);
};

if (!lower.endsWith(".md")) deny(`drift-checker may only edit Markdown files. Report the change to ${file} instead.`);
if (!/(^|\/)(docs\/|claude\.md$)/.test(lower) && !/(^|\/)[^/]*\/claude\.md$/.test(lower))
  deny("drift-checker may only edit docs/ and CLAUDE.md files; report other changes instead.");
if (/(^|\/)docs\/adr\//.test(lower)) deny("Accepted ADRs are records; propose a new ADR in your report instead.");
if (/(^|\/)docs\/architecture\/aura-ai-architecture-handover\.md$/.test(lower))
  deny("The architecture handover changes only through an ADR or owner decision; report the drift instead.");
if (/(^|\/)docs\/history\//.test(lower)) deny("docs/history/ is an archive; report changes instead.");
