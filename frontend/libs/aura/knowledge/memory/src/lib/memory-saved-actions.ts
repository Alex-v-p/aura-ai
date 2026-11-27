import { Injectable, inject, signal } from '@angular/core';
import type { MemoryDetail, MemorySummary } from '@aura/aura-api-client';
import { AuraMemoryApi } from './memory-api';
import { isActionableReviewCandidate, MEMORY_API, type MemoryApi } from './memory-models';

export type MemoryPinResult = { readonly ok: true; readonly memory: MemoryDetail } | { readonly ok: false; readonly status: number | null; readonly busy?: boolean };

/**
 * Page-level calls the Saved list makes outside MemoryStore: the To review count for the chip row
 * and Pin/Unpin straight from a row menu (MemoryStore only pins the open detail).
 * Provide it on the page component.
 */
@Injectable()
export class MemorySavedActions {
  private readonly api: MemoryApi = inject(MEMORY_API, { optional: true }) ?? inject(AuraMemoryApi);
  private generation = 0;
  /** Actionable suggestions on the first review page; null when unknown. */
  readonly reviewCount = signal<number | null>(null);
  /** True when more suggestions exist beyond the first page ("50+"). */
  readonly reviewCountMore = signal(false);
  /** True when the count couldn't be loaded (the chip then shows a dash). */
  readonly reviewCountFailed = signal(false);
  readonly pinning = signal<ReadonlySet<string>>(new Set());

  async loadReviewCount(): Promise<void> {
    const generation = ++this.generation;
    try {
      const page = await this.api.listCandidates(undefined, 'review');
      if (generation !== this.generation) return;
      this.reviewCount.set(page.items.filter((item) => item.state === 'review' && isActionableReviewCandidate(item)).length);
      this.reviewCountMore.set(page.nextCursor !== null);
      this.reviewCountFailed.set(false);
    } catch {
      // The count is a hint only; the list itself reports load and session problems.
      if (generation === this.generation) { this.reviewCount.set(null); this.reviewCountMore.set(false); this.reviewCountFailed.set(true); }
    }
  }

  clear(): void { ++this.generation; this.reviewCount.set(null); this.reviewCountMore.set(false); this.reviewCountFailed.set(false); this.pinning.set(new Set()); }

  async setPinned(memory: Pick<MemorySummary, 'id' | 'scope' | 'version'>, pinned: boolean): Promise<MemoryPinResult> {
    if (this.pinning().has(memory.id)) return { ok: false, status: null, busy: true };
    this.pinning.update((ids) => new Set(ids).add(memory.id));
    try {
      return { ok: true, memory: await this.api.updatePin(memory.id, pinned, memory.version, memory.scope) };
    } catch (error: unknown) {
      const status = (error as { readonly status?: unknown } | null)?.status;
      return { ok: false, status: typeof status === 'number' ? status : null };
    } finally {
      this.pinning.update((ids) => { const next = new Set(ids); next.delete(memory.id); return next; });
    }
  }
}
