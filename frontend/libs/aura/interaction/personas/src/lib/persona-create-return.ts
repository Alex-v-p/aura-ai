/**
 * Round trip New assistant → New personality → back (ASST-07, PERS-02).
 *
 * New assistant links to `/personas/new?returnTo=/agents/new`. After Save the personality page
 * navigates back to `returnTo` with `?personality=<current revision id>`, which the assistant form
 * reads to pick it (same name as `AGENT_CREATE_PICKED_PERSONALITY_PARAM` in the agents library;
 * duplicated here because personas must not import agents).
 */
export const PICKED_PERSONALITY_PARAM = 'personality';

/** Only same-app paths under /agents/ are accepted; anything else is ignored. */
export function safeReturnTo(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const candidate = value;
  if (!candidate.startsWith('/agents/') || candidate.length > 512) return null;
  if (candidate.startsWith('//') || candidate.includes('\\') || candidate.includes('//')) return null;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(candidate)) return null;
  if (/(^|\/)\.\.?(\/|$|\?|#)/.test(candidate)) return null;
  try {
    const parsed = new URL(candidate, 'https://aura.invalid');
    if (parsed.origin !== 'https://aura.invalid' || !parsed.pathname.startsWith('/agents/')) return null;
  } catch {
    return null;
  }
  return candidate;
}

/** Human name of where Save returns to, for the "You came from …" banner. */
export function returnToLabel(returnTo: string): string {
  const path = returnTo.split(/[?#]/)[0];
  return path === '/agents/new' ? 'New assistant' : 'the assistant';
}

/** `returnTo` plus the picked personality, keeping any query the caller sent. */
export function returnUrlWithPick(returnTo: string, revisionId: string): string {
  const [beforeHash, hash = ''] = returnTo.split('#', 2);
  const [path, query = ''] = beforeHash.split('?', 2);
  const params = new URLSearchParams(query);
  params.set(PICKED_PERSONALITY_PARAM, revisionId);
  return `${path}?${params.toString()}${hash ? `#${hash}` : ''}`;
}
