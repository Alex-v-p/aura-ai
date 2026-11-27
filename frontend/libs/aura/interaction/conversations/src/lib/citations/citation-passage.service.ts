import { Injectable, inject, signal, type Signal, type WritableSignal } from '@angular/core';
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

const IDLE: CitationPassage = { status: 'idle' };
/** States that `load` leaves alone; only `retry` starts again from them (except loading). */
const SETTLED = new Set<CitationPassage['status']>(['loading', 'ready', 'gone', 'unavailable']);

interface Entry {
  readonly state: WritableSignal<CitationPassage>;
  readonly view: Signal<CitationPassage>;
}

/**
 * Loads and caches the passage behind each cited source, keyed by `source.key`.
 * Files and web pages are read from the API on `load`; memories come from `source.inlinePassage`.
 * Passage text is untrusted and is never logged.
 */
@Injectable({ providedIn: 'root' })
export class CitationPassageService {
  private readonly api = inject(CitationPassageApi);
  private readonly entries = new Map<string, Entry>();
  /** Memory and deleted sources: derived from the source itself, rebuilt when its inline text changes. */
  private readonly derived = new Map<string, { readonly inline: string | null | undefined; readonly view: Signal<CitationPassage> }>();
  /** Task id -> research id (null when the task isn't a research task). Failed lookups are not kept. */
  private readonly researchIds = new Map<string, Promise<string | null>>();

  /** The passage for `source`; 'idle' until `load` is called. Safe to call from templates and computeds. */
  passage(source: CitationSource): Signal<CitationPassage> {
    const ref = source.ref;
    if (ref.kind === 'memory' || ref.kind === 'gone') {
      const cached = this.derived.get(source.key);
      if (cached && cached.inline === source.inlinePassage) return cached.view;
      const view = signal(derivedPassage(source)).asReadonly();
      this.derived.set(source.key, { inline: source.inlinePassage, view });
      return view;
    }
    return this.entry(source.key).view;
  }

  /** Starts loading the passage; does nothing while it is loading or once it has settled. */
  load(source: CitationSource): void {
    if (source.ref.kind === 'memory' || source.ref.kind === 'gone') return;
    const entry = this.entry(source.key);
    if (SETTLED.has(entry.state().status)) return;
    entry.state.set({ status: 'loading' });
    void this.fetch(source).then((passage) => entry.state.set(passage));
  }

  /** Loads the passage again (after an error). Does nothing while a load is running. */
  retry(source: CitationSource): void {
    if (source.ref.kind === 'memory' || source.ref.kind === 'gone') return;
    const entry = this.entry(source.key);
    if (entry.state().status === 'loading') return;
    entry.state.set(IDLE);
    this.load(source);
  }

  private entry(key: string): Entry {
    let entry = this.entries.get(key);
    if (!entry) {
      const state = signal<CitationPassage>(IDLE);
      entry = { state, view: state.asReadonly() };
      this.entries.set(key, entry);
    }
    return entry;
  }

  private async fetch(source: CitationSource): Promise<CitationPassage> {
    const ref = source.ref;
    try {
      if (ref.kind === 'file') return documentPassageToReady(await this.api.documentPassage(ref.documentId, ref.locator));
      if (ref.kind !== 'web') return { status: 'unavailable' };
      const researchId = ref.researchId ?? (ref.taskId ? await this.researchIdForTask(ref.taskId) : null);
      if (!researchId) return { status: 'unavailable' };
      return evidencePassagesToReady(await this.api.researchEvidence(researchId, ref.sourceId), source.claim);
    } catch (error) {
      return error instanceof ApiError && error.status === 404 ? { status: 'gone' } : { status: 'error' };
    }
  }

  private researchIdForTask(taskId: string): Promise<string | null> {
    let lookup = this.researchIds.get(taskId);
    if (!lookup) {
      lookup = this.api.task(taskId).then((task) => (task.sourceKind === 'research' && task.sourceId ? task.sourceId : null));
      this.researchIds.set(taskId, lookup);
      void lookup.catch(() => this.researchIds.delete(taskId));
    }
    return lookup;
  }
}

function derivedPassage(source: CitationSource): CitationPassage {
  if (source.ref.kind === 'gone') return { status: 'gone' };
  if (source.inlinePassage === null) return { status: 'loading' };
  if (source.inlinePassage === undefined || !source.inlinePassage.trim()) return { status: 'unavailable' };
  return { status: 'ready', before: '', passage: source.inlinePassage, after: '' };
}
