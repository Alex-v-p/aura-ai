import { Injectable, inject } from '@angular/core';
import type { MemoryLifecycleStatus, MemoryScope, MemorySummary } from '@aura/aura-api-client';
import { AuraMemoryApi } from './memory-api';
import { MEMORY_API, type MemoryApi } from './memory-models';

export type MemoryActionResult = { readonly ok: true } | { readonly ok: false; readonly status: number | null; readonly error: unknown };

/**
 * Detail-only calls the shared MemoryStore does not cover: the link picker search (it must not
 * replace the list page's results), changes to the *other* memory of a link, and Undo after the
 * detail has closed. Provide it on the component.
 */
@Injectable()
export class MemoryDetailActions {
  private readonly api: MemoryApi = inject(MEMORY_API, { optional: true }) ?? inject(AuraMemoryApi);

  /** Memories in the same scope (a link can't cross scopes), newest first, without the memory itself. */
  async search(query: string, scope: MemoryScope, excludeId: string): Promise<ReadonlyArray<MemorySummary>> {
    const filters = scope.type === 'agent'
      ? { scopeType: 'agent' as const, agentProfileId: scope.agentProfileId }
      : { scopeType: 'user' as const };
    const page = await this.api.listMemories(undefined, { ...filters, ...(query.trim() ? { q: query.trim() } : {}) });
    return page.items.filter((item) => item.id !== excludeId && item.status !== 'archived');
  }

  /** "Replaces": the other memory is out of date, so it is marked replaced, pointing at this one. */
  async markReplaced(other: MemorySummary, replacementId: string): Promise<MemoryActionResult> {
    return this.run(async () => {
      const fresh = await this.api.getMemory(other.id, other.scope);
      await this.api.updateStatus(other.id, 'superseded', fresh.version, replacementId, other.scope);
    });
  }

  /** Undo a status change, reading the latest version first so it works after the drawer closed. */
  async restoreStatus(id: string, scope: MemoryScope, status: MemoryLifecycleStatus): Promise<MemoryActionResult> {
    return this.run(async () => {
      const fresh = await this.api.getMemory(id, scope);
      if (fresh.status !== status) await this.api.updateStatus(id, status, fresh.version, null, scope);
    });
  }

  /** Undo a pin change after the drawer closed. */
  async restorePin(id: string, scope: MemoryScope, pinned: boolean): Promise<MemoryActionResult> {
    return this.run(async () => {
      const fresh = await this.api.getMemory(id, scope);
      if (fresh.pinned !== pinned) await this.api.updatePin(id, pinned, fresh.version, scope);
    });
  }

  private async run(action: () => Promise<void>): Promise<MemoryActionResult> {
    try { await action(); return { ok: true }; } catch (error: unknown) { return { ok: false, status: errorStatus(error), error }; }
  }
}

export function errorStatus(error: unknown): number | null {
  const status = (error as { readonly status?: unknown } | null)?.status;
  return typeof status === 'number' ? status : null;
}
