import { Injectable, computed, inject, signal, type Signal, type WritableSignal } from '@angular/core';
import { AURA_API_OPERATIONS, type DocumentPassage, type DurableTaskDetail, type ResearchEvidencePassages } from '@aura/aura-api-client';
import { ApiError, AuraHttpTransport } from '@aura/aura-http';
import type { CitationPassage, CitationSource } from './citation-models';
import { documentPassageToReady, evidencePassagesToReady } from './citation-text';

/** The three reads behind citation passages. Separate so specs can replace it or fake `fetch`. */
@Injectable({ providedIn: 'root' })
export class CitationPassageApi {
  private readonly transport = new AuraHttpTransport({
    cache: 'no-store',
    omitQueryValues: 'undefined',
    toError: (response) => new ApiError(response.status, `Passage unavailable (${response.status}).`),
  });

  documentPassage(documentId: string, locator: string): Promise<DocumentPassage> {
    return this.transport.json<DocumentPassage>(AURA_API_OPERATIONS.getDocumentPassage, {
      path: { document_id: documentId },
      query: { locator },
    });
  }

  researchEvidence(researchId: string, sourceId: string): Promise<ResearchEvidencePassages> {
    return this.transport.json<ResearchEvidencePassages>(AURA_API_OPERATIONS.getResearchEvidencePassages, {
      path: { research_id: researchId, source_id: sourceId },
    });
  }

  task(taskId: string): Promise<DurableTaskDetail> {
    return this.transport.json<DurableTaskDetail>(AURA_API_OPERATIONS.getDurableTask, { path: { task_id: taskId } });
  }
}

/** Most sources kept in memory; the least recently used are dropped first. */
export const CITATION_PASSAGE_CACHE_SIZE = 50;

/** What the server said, before it is shaped for one claim. */
type RawPassage =
  | { readonly status: 'idle' | 'loading' | 'gone' | 'unavailable' | 'error' }
  | { readonly status: 'document'; readonly data: DocumentPassage }
  | { readonly status: 'evidence'; readonly data: ResearchEvidencePassages };

interface Entry {
  readonly raw: WritableSignal<RawPassage>;
  /** One view per claim: the same web excerpts highlight differently for different claims. */
  readonly views: Map<string, Signal<CitationPassage>>;
  inFlight: boolean;
}

const SETTLED = new Set<RawPassage['status']>(['document', 'evidence', 'gone', 'unavailable']);

/**
 * Loads and caches the passage behind each cited source. Server responses are cached per source
 * (file + locator, or research + source id); the highlighted part is derived per claim. Memories
 * come from `source.inlinePassage`. Passage text is untrusted and is never logged.
 */
@Injectable({ providedIn: 'root' })
export class CitationPassageService {
  private readonly api = inject(CitationPassageApi);
  private readonly entries = new Map<string, Entry>();
  /** Memory and deleted sources: derived from the source itself, rebuilt when its inline fields change. */
  private readonly derived = new Map<string, { readonly fingerprint: string; readonly view: Signal<CitationPassage> }>();
  /** Task id -> research id (null when the task isn't a research task). Failed lookups are not kept. */
  private readonly researchIds = new Map<string, Promise<string | null>>();

  /** The passage for `source`; 'idle' until `load` is called. Safe to call from templates and computeds. */
  passage(source: CitationSource): Signal<CitationPassage> {
    const ref = source.ref;
    if (ref.kind === 'memory' || ref.kind === 'gone') {
      const fingerprint = `${source.inlineState ?? ''}\u0000${source.inlinePassage === undefined ? 'u' : source.inlinePassage === null ? 'n' : `s${source.inlinePassage}`}`;
      const cached = this.derived.get(source.key);
      if (cached && cached.fingerprint === fingerprint) return cached.view;
      const view = signal(derivedPassage(source)).asReadonly();
      this.derived.set(source.key, { fingerprint, view });
      trim(this.derived);
      return view;
    }
    // A plain lookup: templates call this for every listed source on every render, so it must
    // never reorder or evict (a report can list more sources than the cache holds).
    const entry = this.entry(cacheKey(source), false);
    const claim = ref.kind === 'web' ? (source.claim ?? '') : '';
    let view = entry.views.get(claim);
    if (!view) {
      view = computed(() => shape(entry.raw(), claim));
      entry.views.set(claim, view);
    }
    return view;
  }

  /** Starts loading the passage; does nothing while it is loading or once it has settled. */
  load(source: CitationSource): void {
    if (!remote(source)) return;
    const entry = this.entry(cacheKey(source));
    if (entry.inFlight || SETTLED.has(entry.raw().status)) return;
    this.fetchInto(entry, source);
  }

  /**
   * Fetches the passage again (the panel calls this each time it opens, so a file or research
   * deleted since shows as gone). A passage already shown stays visible until the new one arrives.
   * Does nothing while a request for the same source is running.
   */
  refresh(source: CitationSource): void {
    if (!remote(source)) return;
    const entry = this.entry(cacheKey(source));
    if (entry.inFlight) return;
    this.fetchInto(entry, source);
  }

  /** Loads the passage again after an error. Does nothing while a load is running. */
  retry(source: CitationSource): void { this.refresh(source); }

  /** Forgets every cached passage and task lookup (for example when the session ends). */
  clear(): void {
    this.entries.clear();
    this.derived.clear();
    this.researchIds.clear();
  }

  /** The cache entry for `key`; with `touch`, marks it most recently used and trims the cache. */
  private entry(key: string, touch = true): Entry {
    let entry = this.entries.get(key);
    if (entry && !touch) return entry;
    if (entry) {
      // Re-insert so the Map's order is least recently used first.
      this.entries.delete(key);
    } else {
      entry = { raw: signal<RawPassage>({ status: 'idle' }), views: new Map(), inFlight: false };
    }
    this.entries.set(key, entry);
    if (touch) trim(this.entries, (dropped) => !dropped.inFlight && dropped !== entry);
    return entry;
  }

  private fetchInto(entry: Entry, source: CitationSource): void {
    entry.inFlight = true;
    const status = entry.raw().status;
    if (status !== 'document' && status !== 'evidence') entry.raw.set({ status: 'loading' });
    void this.fetch(source).then((raw) => {
      entry.inFlight = false;
      entry.raw.set(raw);
    });
  }

  private async fetch(source: CitationSource): Promise<RawPassage> {
    const ref = source.ref;
    try {
      if (ref.kind === 'file') return { status: 'document', data: await this.api.documentPassage(ref.documentId, ref.locator) };
      if (ref.kind !== 'web') return { status: 'unavailable' };
      const researchId = ref.researchId ?? (ref.taskId ? await this.researchIdForTask(ref.taskId) : null);
      if (!researchId) return { status: 'unavailable' };
      return { status: 'evidence', data: await this.api.researchEvidence(researchId, ref.sourceId) };
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) this.clear();
      return error instanceof ApiError && error.status === 404 ? { status: 'gone' } : { status: 'error' };
    }
  }

  private researchIdForTask(taskId: string): Promise<string | null> {
    let lookup = this.researchIds.get(taskId);
    if (!lookup) {
      lookup = this.api.task(taskId).then((task) => (task.sourceKind === 'research' && task.sourceId ? task.sourceId : null));
      this.researchIds.set(taskId, lookup);
      void lookup.catch(() => this.researchIds.delete(taskId));
      trim(this.researchIds);
    }
    return lookup;
  }
}

function remote(source: CitationSource): boolean {
  return source.ref.kind === 'file' || source.ref.kind === 'web';
}

/** Cache identity from the reference itself, so two lists that reuse a display key don't share passages. */
function cacheKey(source: CitationSource): string {
  const ref = source.ref;
  if (ref.kind === 'file') return `file\u0000${ref.documentId}\u0000${ref.locator}`;
  if (ref.kind === 'web') return `web\u0000${ref.researchId ?? ''}\u0000${ref.taskId ?? ''}\u0000${ref.sourceId}`;
  return `other\u0000${source.key}`;
}

/** Drops the oldest entries beyond the cache size (skipping ones `canDrop` refuses). */
function trim<V>(map: Map<string, V>, canDrop: (value: V) => boolean = () => true): void {
  if (map.size <= CITATION_PASSAGE_CACHE_SIZE) return;
  for (const [key, value] of map) {
    if (map.size <= CITATION_PASSAGE_CACHE_SIZE) return;
    if (canDrop(value)) map.delete(key);
  }
}

function shape(raw: RawPassage, claim: string): CitationPassage {
  switch (raw.status) {
    case 'document': return documentPassageToReady(raw.data);
    case 'evidence': return evidencePassagesToReady(raw.data, claim);
    default: return { status: raw.status };
  }
}

function derivedPassage(source: CitationSource): CitationPassage {
  if (source.ref.kind === 'gone') return { status: 'gone' };
  if (source.inlineState === 'error') return { status: 'error' };
  if (source.inlineState === 'pending') return { status: 'unavailable' };
  if (source.inlinePassage === null) return { status: 'loading' };
  if (source.inlinePassage === undefined || !source.inlinePassage.trim()) return { status: 'unavailable' };
  return { status: 'ready', before: '', passage: source.inlinePassage, after: '' };
}
