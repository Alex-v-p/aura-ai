export type LiveInvalidationTarget = { readonly resourceType: string | null; readonly resourceId: string | null };

/** Read the metadata-only target of a live frame; anything malformed is ignored safely. */
export function parseLiveInvalidation(data: string | null | undefined): LiveInvalidationTarget {
  try {
    const payload = JSON.parse(data || '{}') as { readonly resourceType?: unknown; readonly resourceId?: unknown };
    return {
      resourceType: typeof payload.resourceType === 'string' ? payload.resourceType : null,
      resourceId: typeof payload.resourceId === 'string' ? payload.resourceId : null,
    };
  } catch {
    return { resourceType: null, resourceId: null };
  }
}

/**
 * A native EventSource may replay the last frame after reconnecting, and the
 * transport also exposes named frames through both addEventListener and
 * onmessage. Stable event IDs make both deliveries idempotent without
 * suppressing synthetic metadata events that have no ID.
 */
export class LiveEventIdWindow {
  private readonly ids = new Set<string>();

  constructor(private readonly capacity = 256) {}

  /** False when this id was already delivered; frames without an id are always accepted. */
  accept(eventId: string | null | undefined): boolean {
    if (!eventId) return true;
    if (this.ids.has(eventId)) return false;
    this.ids.add(eventId);
    if (this.ids.size > this.capacity) {
      const oldest = this.ids.values().next().value;
      if (typeof oldest === 'string') this.ids.delete(oldest);
    }
    return true;
  }

  get size(): number { return this.ids.size; }

  clear(): void { this.ids.clear(); }
}
