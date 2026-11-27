import type { MemoryDetail, MemoryProvenance, MemorySource } from '@aura/aura-api-client';
import type { AuraIconName } from '@aura/shared/ui';
import { provenanceIcon, provenanceTitle, shortDate } from './memory-detail-words';

/** The identifier-only origin of a memory (`MemorySummary.source`, `MemoryDetail.source`, or one provenance item). */
export type MemorySourceInput = Pick<MemorySource, 'type' | 'conversationId' | 'messageId' | 'observedAt'>;

/** Where a memory came from, in plain words, with a link to the chat (at the message) when Aura knows it. */
export interface MemorySourceView {
  readonly icon: AuraIconName;
  readonly label: string;
  readonly link: { readonly commands: ReadonlyArray<string>; readonly queryParams: Readonly<Record<string, string>> } | null;
  readonly date: string | null;
}

/**
 * "From a chat" (chat messages, and chat suggestions you approved, which Core records as `run`),
 * "Added by you", "Imported" or "Added by Aura". Links to `/conversation/<id>?message=<id>` when the
 * chat is known. The chat does not scroll to `?message=` yet; the link is still the right one.
 */
export function memorySourceView(source: MemorySourceInput | null | undefined, now = new Date()): MemorySourceView | null {
  if (!source) return null;
  const queryParams: Record<string, string> = source.messageId ? { message: source.messageId } : {};
  const link = source.conversationId ? { commands: ['/conversation', source.conversationId], queryParams } : null;
  return { icon: provenanceIcon(source.type), label: provenanceTitle(source.type), link, date: shortDate(source.observedAt, now) || null };
}

/** Lets one "Why Aura knows this" item reuse the same view. */
export function memorySourceFromProvenance(provenance: MemoryProvenance): MemorySourceInput {
  return {
    type: provenance.type,
    conversationId: provenance.conversationId ?? null,
    messageId: provenance.messageId ?? null,
    observedAt: provenance.observedAt ?? provenance.createdAt,
  };
}

/**
 * The detail's `source`, else Core's origin rule (`memory_origin`): the provenance on the lowest
 * revision wins (earliest observed, then id), else the earliest provenance overall; null without any.
 */
export function memoryDetailSource(detail: Pick<MemoryDetail, 'source' | 'provenance' | 'revisions'>): MemorySourceInput | null {
  if (detail.source) return detail.source;
  if (!detail.provenance.length) return null;
  const time = (item: MemoryProvenance) => Date.parse(item.observedAt ?? item.createdAt) || 0;
  const earliest = (items: ReadonlyArray<MemoryProvenance>) =>
    [...items].sort((a, b) => time(a) - time(b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))[0];
  for (const revision of [...detail.revisions].sort((a, b) => a.revision - b.revision)) {
    const attached = detail.provenance.filter((item) => item.memoryRevisionId === revision.id);
    if (attached.length) return memorySourceFromProvenance(earliest(attached));
  }
  return memorySourceFromProvenance(earliest(detail.provenance));
}
