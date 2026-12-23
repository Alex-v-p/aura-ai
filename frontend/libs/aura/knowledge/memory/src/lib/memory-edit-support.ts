/**
 * Edit in place (memory manager). Core keeps a reason on every corrected revision; when you edit
 * without writing one, Aura sends this default so History can show "Edited by you" without a
 * "Why:" line.
 */
export const MEMORY_EDIT_DEFAULT_REASON = 'Edited by you';

/** True when a revision's reason is the default one (or missing), so History shows no "Why:" line. */
export function isDefaultEditReason(reason: string | null | undefined): boolean {
  return !reason?.trim() || reason.trim() === MEMORY_EDIT_DEFAULT_REASON;
}

/** The reason sent to Core: what you wrote, or the default when you left it empty. */
export function editReasonToSend(reason: string): string {
  return reason.trim() || MEMORY_EDIT_DEFAULT_REASON;
}
