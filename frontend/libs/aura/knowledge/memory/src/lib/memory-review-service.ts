import { Injectable, inject, signal } from '@angular/core';
import type { MemoryCandidateSummary, MemoryScope, MemorySummary } from '@aura/aura-api-client';
import { AuraMemoryApi } from './memory-api';
import { MEMORY_API, type MemoryApi } from './memory-models';

export interface RelatedMemoryView { readonly id: string; readonly text: string | null; readonly loading: boolean }

/**
 * Small page-level helpers that MemoryStore doesn't cover (MemoryStore stays coordinator-owned):
 * the related memory's text for "If you keep it", the related-memory search picker, and
 * Don't keep for an incomplete suggestion (the store refuses non-actionable candidates, Core accepts it).
 */
@Injectable()
export class MemoryReviewService {
  private readonly api: MemoryApi = inject(MEMORY_API, { optional: true }) ?? inject(AuraMemoryApi);
  readonly related = signal<RelatedMemoryView | null>(null);
  private relatedGeneration = 0;

  async loadRelated(id: string | null, scope: MemoryScope | null): Promise<void> {
    const generation = ++this.relatedGeneration;
    if (!id) { this.related.set(null); return; }
    this.related.set({ id, text: null, loading: true });
    try {
      const memory = await this.api.getMemory(id, scope ?? undefined);
      if (generation === this.relatedGeneration) this.related.set({ id, text: memory.currentRevision.content, loading: false });
    } catch {
      // Honest fallback: the sentence says "an existing memory" and still links to it.
      if (generation === this.relatedGeneration) this.related.set({ id, text: null, loading: false });
    }
  }

  async searchMemories(query: string): Promise<ReadonlyArray<MemorySummary>> {
    const q = query.trim();
    const page = await this.api.listMemories(undefined, q ? { q, scopeType: 'all' } : { scopeType: 'all' });
    return page.items.slice(0, 8);
  }

  /** Don't keep for a suggestion the store won't act on (MEM-23). Throws the API error on failure. */
  async rejectDirect(candidate: Pick<MemoryCandidateSummary, 'id' | 'version'>, reason: string): Promise<void> {
    await this.api.rejectCandidate(candidate.id, candidate.version, reason);
  }
}
