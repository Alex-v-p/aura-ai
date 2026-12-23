import type { AgentToolPolicy, ToolDescriptorSummary, ToolGrant } from '@aura/aura-api-client';
import { shortDate } from './agent-detail-state';
import { DOCUMENT_SEARCH_TOOL_ID, MEMORY_SEARCH_TOOL_ID } from './tool-policy-models';

/** Plain-language wording for the "What it can use" tab. Pure functions, no Angular. */

export interface PlainTool {
  readonly key: string;
  readonly name: string;
  readonly description: string;
  /** Short noun for summaries ("memory", "files"); null for tools without one. */
  readonly noun: string | null;
  /** Verb phrase for the saved toast ("search your memory"); null when unknown. */
  readonly verb: string | null;
}

interface KnownTool { readonly name: string; readonly description: string; readonly noun: string; readonly verb: string }

/**
 * Plain wording for every tool Core registers (services/aura-core runtime/tools/public.py). The
 * registry's own display names and descriptions are technical, so they only show under
 * "Show technical details" (see technicalToolText).
 */
const KNOWN: Readonly<Record<string, KnownTool>> = {
  [MEMORY_SEARCH_TOOL_ID]: { name: 'Search your memory', description: 'Looks up things Aura saved about you, so answers can use them.', noun: 'memory', verb: 'search your memory' },
  [DOCUMENT_SEARCH_TOOL_ID]: { name: 'Search your files', description: 'Reads files in your Library that are ready to use.', noun: 'files', verb: 'search your files' },
  'web.research': { name: 'Research the web', description: 'Starts a web research task that runs in the background and reports back.', noun: 'web research', verb: 'research the web' },
  'reminder.create': { name: 'Set a reminder', description: 'Sets a one-time reminder for you. Asks you first.', noun: 'reminders', verb: 'set reminders' },
  'reminder.series.create': { name: 'Set a repeating reminder', description: 'Sets a reminder that repeats. Asks you first.', noun: 'reminders', verb: 'set repeating reminders' },
  'reminder.list': { name: 'See your reminders', description: 'Lists your upcoming reminders, up to ten at a time.', noun: 'reminders', verb: 'see your reminders' },
  'reminder.inspect': { name: 'Look at a reminder', description: 'Opens the details of one of your reminders.', noun: 'reminders', verb: 'look at your reminders' },
  'reminder.reschedule': { name: 'Move a reminder', description: 'Changes when one of your reminders goes off. Asks you first.', noun: 'reminders', verb: 'move reminders' },
  'reminder.series.update': { name: 'Change a repeating reminder', description: 'Changes a reminder that repeats. Asks you first.', noun: 'reminders', verb: 'change repeating reminders' },
  'reminder.series.pause': { name: 'Pause a repeating reminder', description: 'Pauses a reminder that repeats. Asks you first.', noun: 'reminders', verb: 'pause repeating reminders' },
  'reminder.series.resume': { name: 'Resume a repeating reminder', description: 'Turns a paused repeating reminder back on. Asks you first.', noun: 'reminders', verb: 'resume repeating reminders' },
  'reminder.cancel': { name: 'Cancel a reminder', description: 'Cancels one reminder, or all of a repeating one. Asks you first.', noun: 'reminders', verb: 'cancel reminders' },
};

/** Fallback for a tool Aura Web has no wording for yet: never shows the registry's technical text. */
export const UNKNOWN_TOOL_DESCRIPTION = 'Another ability Aura can use. Turn on "Show technical details" in Settings to see exactly what it does.';

/** Plain name and description for a tool id, or null when Aura Web has no wording for it. */
export function plainToolWording(toolId: string): { readonly name: string; readonly description: string } | null {
  const known = KNOWN[toolId];
  return known ? { name: known.name, description: known.description } : null;
}

/** The raw registry text, for "Show technical details" only. */
export function technicalToolText(tool: ToolDescriptorSummary): string {
  return [tool.displayName, `${tool.id} v${tool.version}`, tool.permissionScope, tool.description].filter(Boolean).join(' · ');
}

export function toolKey(toolId: string, toolVersion: number): string { return `${toolId}:${toolVersion}`; }

export function grantKeys(policy: AgentToolPolicy | null | undefined): ReadonlySet<string> {
  return new Set((policy?.grants ?? []).map((grant) => toolKey(grant.toolId, grant.toolVersion)));
}

export function keysToGrants(keys: ReadonlySet<string>): ReadonlyArray<ToolGrant> {
  return [...keys].map((key) => {
    const at = key.lastIndexOf(':');
    return { toolId: key.slice(0, at), toolVersion: Number(key.slice(at + 1)) };
  });
}

export function sameKeys(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  return a.size === b.size && [...a].every((key) => b.has(key));
}

export function plainTool(tool: ToolDescriptorSummary): PlainTool {
  const known = KNOWN[tool.id];
  return {
    key: toolKey(tool.id, tool.version),
    name: known?.name ?? tool.displayName,
    description: known?.description ?? UNKNOWN_TOOL_DESCRIPTION,
    noun: known?.noun ?? null,
    verb: known?.verb ?? null,
  };
}

function grantLabel(grant: ToolGrant, catalog: ReadonlyArray<ToolDescriptorSummary>): { noun: string; verb: string | null } {
  const known = KNOWN[grant.toolId];
  if (known) return { noun: known.noun, verb: known.verb };
  const tool = catalog.find((item) => item.id === grant.toolId && item.version === grant.toolVersion);
  return { noun: tool?.displayName ?? 'another ability', verb: null };
}

function joinWords(words: ReadonlyArray<string>): string {
  if (words.length <= 1) return words.join('');
  return `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;
}

function capitalize(text: string): string { return text ? text[0].toUpperCase() + text.slice(1) : text; }

/** "Memory and files", "Files only", "Nothing turned on". */
export function policySummary(policy: AgentToolPolicy, catalog: ReadonlyArray<ToolDescriptorSummary>): string {
  const nouns = [...new Set(policy.grants.map((grant) => grantLabel(grant, catalog).noun))];
  if (!nouns.length) return 'Nothing turned on';
  if (nouns.length === 1) return `${capitalize(nouns[0])} only`;
  return capitalize(joinWords(nouns));
}

/** Toast after saving: "Saved. Home helper can search your memory and files." */
export function savedMessage(assistantName: string, grants: ReadonlyArray<ToolGrant>, catalog: ReadonlyArray<ToolDescriptorSummary>): string {
  if (!grants.length) return `Saved. ${assistantName} won't use anything extra.`;
  const labels = grants.map((grant) => grantLabel(grant, catalog));
  if (labels.some((label) => label.verb === null)) return 'Saved.';
  const searches = labels.every((label) => label.verb?.startsWith('search your '));
  const phrase = searches
    ? `search your ${joinWords(labels.map((label) => label.verb?.slice('search your '.length) ?? ''))}`
    : joinWords(labels.map((label) => label.verb ?? ''));
  return `Saved. ${assistantName} can ${phrase}.`;
}

export interface LimitRow { readonly label: string; readonly value: string }

function seconds(ms: number): string {
  const value = Math.round(ms / 1000);
  return value === 1 ? '1 second' : `${value} seconds`;
}

/** Limits in words for Advanced. Uses the current policy when there is one, else the catalog defaults. */
export function limitsInWords(policy: AgentToolPolicy | null, catalog: ReadonlyArray<ToolDescriptorSummary>): ReadonlyArray<LimitRow> {
  const calls = policy?.maxCallsPerRun;
  const timeoutMs = policy?.timeoutMs ?? Math.max(0, ...catalog.map((tool) => tool.timeoutMs));
  const retries = policy?.retryLimit ?? Math.max(0, ...catalog.map((tool) => tool.retryLimit));
  const readOnly = catalog.every((tool) => tool.classification === 'read');
  const asks = catalog.some((tool) => tool.confirmation === 'always')
    ? 'Yes, before some actions'
    : catalog.some((tool) => tool.confirmation === 'policy') ? 'When the rules say so' : readOnly ? 'Never needed: it only reads' : 'Never';
  return [
    { label: 'Uses per answer', value: calls === undefined ? 'Not set yet' : calls === 0 ? 'None' : calls === 1 ? 'Once each' : `Up to ${calls} times each` },
    { label: 'Time limit', value: timeoutMs ? `${seconds(timeoutMs)} per search` : 'Not set yet' },
    { label: 'Retries', value: retries ? `Up to ${retries}` : 'None' },
    { label: 'Asks you first', value: asks },
    { label: 'Set by', value: "Aura (can't be raised here)" },
  ];
}

/** "Once per answer, 30 seconds" for a version's details. */
export function limitsShort(policy: AgentToolPolicy): string {
  if (!policy.grants.length || policy.maxCallsPerRun === 0) return 'Not used';
  const calls = policy.maxCallsPerRun === 1 ? 'Once per answer' : `Up to ${policy.maxCallsPerRun} times per answer`;
  return `${calls}, ${seconds(policy.timeoutMs)}`;
}

/** "Today", "20 Nov", or "3 Oct 2025" for other years. */
export function versionDate(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Date not known';
  if (date.toDateString() === now.toDateString()) return 'Today';
  return shortDate(iso, now);
}

/** All read-only tools: the subtitle can promise "it can only read". */
export function onlyReads(catalog: ReadonlyArray<ToolDescriptorSummary>): boolean {
  return catalog.length > 0 && catalog.every((tool) => tool.classification === 'read');
}
