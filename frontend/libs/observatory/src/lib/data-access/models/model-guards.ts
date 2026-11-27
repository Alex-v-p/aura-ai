/** Small shared value guards used by the model parsers. */

const MAX_DEFINITION_TEXT = 256;
export const MAX_DEFINITION_ITEMS = 128;
export const MAX_TOPOLOGY_NODES = 100;
export const MAX_TOPOLOGY_EDGES = 200;
export function record(value: unknown): Record<string, unknown> | null { return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null; }
export function safeText(value: unknown): value is string { return typeof value === 'string' && value.length > 0 && value.length <= MAX_DEFINITION_TEXT && !Array.from(value).some((character) => { const code = character.codePointAt(0) ?? 0; return code < 0x20 || code === 0x7f; }); }
export function boundedTextList(value: unknown): value is ReadonlyArray<string> { return Array.isArray(value) && value.length <= MAX_DEFINITION_ITEMS && value.every((item) => safeText(item)); }
export function boundedNullableText(value: unknown): value is string | null { return value === null || safeText(value); }
