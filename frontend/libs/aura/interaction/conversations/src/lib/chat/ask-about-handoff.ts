import { effect, untracked, type Injector, type Signal } from '@angular/core';
import { ATTACHMENT_MAX_PER_MESSAGE } from '../conversation-attachments';

/**
 * "Ask about this collection" (Files): the Files page opens `/conversation` with router state
 * `{ auraAskAbout: { documentIds, label } }` (never the URL). The chat route reads it once, opens a draft
 * with those files attached and lets the person write the question.
 */
export const ASK_ABOUT_STATE_KEY = 'auraAskAbout';
export const ASK_ABOUT_LABEL_MAX = 200;
/** Paging cap when the attached files are not on the first page of the file list (50 per page). */
export const ASK_ABOUT_MAX_LIST_PAGES = 20;

const DOCUMENT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

export interface AskAboutHandoff {
  readonly documentIds: ReadonlyArray<string>;
  readonly label: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Reads the handoff from navigation or history state. Anything unexpected is ignored (returns null):
 * 1..8 unique document ids that look like UUIDs, and a label of at most 200 characters.
 */
export function parseAskAboutState(state: unknown): AskAboutHandoff | null {
  if (!isRecord(state)) return null;
  const value = state[ASK_ABOUT_STATE_KEY];
  if (!isRecord(value)) return null;
  const { documentIds, label } = value;
  if (!Array.isArray(documentIds) || documentIds.length < 1 || documentIds.length > ATTACHMENT_MAX_PER_MESSAGE) return null;
  if (!documentIds.every((id): id is string => typeof id === 'string' && DOCUMENT_ID.test(id))) return null;
  if (new Set(documentIds.map((id) => id.toLowerCase())).size !== documentIds.length) return null;
  if (typeof label !== 'string' || label.length > ASK_ABOUT_LABEL_MAX) return null;
  return { documentIds: [...documentIds], label: label.replace(/\p{Cc}+/gu, ' ').replace(/\s+/gu, ' ').trim() };
}

export function askAboutNotice(label: string): string {
  return label ? `Asking about "${label}". Write your question.` : 'Asking about the files you picked. Write your question.';
}

/** Drops the handoff from the current history entry, so a reload or Back never applies it again. */
export function clearAskAboutHistoryState(): void {
  if (typeof window === 'undefined') return;
  const state: unknown = window.history.state;
  if (!isRecord(state) || !(ASK_ABOUT_STATE_KEY in state)) return;
  const rest: Record<string, unknown> = { ...state };
  delete rest[ASK_ABOUT_STATE_KEY];
  window.history.replaceState(rest, '', window.location.href);
}

/** The part of the Files store the composer reads names and readiness from. */
export interface AskAboutDocumentList {
  readonly documents: Signal<{ readonly items: ReadonlyArray<{ readonly id: string }>; readonly nextCursor: string | null }>;
  readonly loading: Signal<boolean>;
  readonly loadMoreError: Signal<boolean>;
  loadMore(): Promise<void>;
}

/** Says honestly that some files were dropped, so Send is never blocked without a reason. */
export function askAboutDroppedNotice(attached: number, total: number): string {
  return attached === 0
    ? 'Aura couldn\'t attach these files. Add them with Add files.'
    : `Aura attached ${attached} of the ${total} files. Some older files couldn't be attached; add them with Add files.`;
}

/**
 * The composer names a picked file, and lets it be sent, only when the file is in the loaded file list.
 * A collection's files can sit past the first page, so page on (bounded) until every still-attached
 * file is listed. Stops once none of them is attached any more (sent or removed). When the files can't
 * be listed (page cap reached, paging failed, or the list ended without them after a load), `giveUp`
 * gets the unlisted ids so the caller can drop them and say so, instead of leaving Send blocked.
 */
export function keepAskAboutDocumentsListed(
  list: AskAboutDocumentList,
  stillAttached: () => ReadonlyArray<string>,
  injector: Injector,
  giveUp: (unlisted: ReadonlyArray<string>) => void = () => undefined,
): void {
  let pages = 0;
  // The store may still hold an older page (or nothing) until the composer's own load runs, so the end of
  // the list only counts once a load has been seen.
  let sawLoad = false;
  const watcher = effect(() => {
    const wanted = stillAttached();
    const page = list.documents();
    const loading = list.loading();
    if (loading) sawLoad = true;
    if (wanted.length === 0) { watcher.destroy(); return; }
    if (loading) return;
    const unlisted = wanted.filter((id) => !page.items.some((item) => item.id === id));
    if (unlisted.length === 0) return;
    const exhausted = list.loadMoreError() || pages >= ASK_ABOUT_MAX_LIST_PAGES || (sawLoad && page.nextCursor === null);
    if (exhausted) { watcher.destroy(); untracked(() => giveUp(unlisted)); return; }
    if (page.nextCursor === null) return;
    pages += 1;
    sawLoad = true;
    untracked(() => void list.loadMore());
  }, { injector });
}
