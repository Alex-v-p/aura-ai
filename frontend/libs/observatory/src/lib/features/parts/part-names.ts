/**
 * Plain part names worked out on the client from the component ID (backend-assumptions,
 * Observatory: More). The raw ID stays available as a tooltip and as "Exact ID" under Advanced.
 * Used by Parts of Aura and Compare two runs.
 */

const ACRONYMS: Readonly<Record<string, string>> = {
  api: 'API',
  bff: 'BFF',
  id: 'ID',
  llm: 'LLM',
  sse: 'SSE',
  ui: 'UI',
  url: 'URL',
  http: 'HTTP',
  sql: 'SQL',
};

/** Last segments that say little on their own ("api", "worker"); the segment before them is kept. */
const GENERIC_SEGMENTS = new Set(['api', 'service', 'worker', 'client', 'server', 'store', 'core', 'main', 'default', 'runner', 'agent_run']);

function words(segment: string): string[] {
  return segment.split(/[_\-\s]+/).filter(Boolean).map((word) => ACRONYMS[word.toLowerCase()] ?? word.toLowerCase());
}

function sentenceCase(parts: ReadonlyArray<string>): string {
  const text = parts.join(' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * "aura.integrations.calendar_sync" -> "Calendar sync"; "aura.core.api" -> "Core API";
 * "aura.automation.workflow_step.agent_run" -> "Workflow step agent run".
 */
export function partName(componentId: string | null | undefined): string {
  if (!componentId) return 'Unknown part';
  const segments = componentId.split('.').filter(Boolean);
  if (segments[0] === 'aura' && segments.length > 1) segments.shift();
  if (!segments.length) return 'Unknown part';
  const last = segments[segments.length - 1];
  const picked = GENERIC_SEGMENTS.has(last.toLowerCase()) && segments.length > 1 ? [segments[segments.length - 2], last] : [last];
  const result = sentenceCase(picked.flatMap(words));
  return result || componentId;
}

/** "Settings store · version 1.1.0", "Secret vault · any version". */
export function partWithVersion(componentId: string, version: string | null | undefined): string {
  return `${partName(componentId)} · ${version ? `version ${version}` : 'any version'}`;
}
