import { Injectable, inject, signal } from '@angular/core';
import type { RunEvidenceManifest } from '@aura/observatory-api-client';
import { isCurrentCapturedRunEvidenceManifest } from '../../observatory-models';
import { ObservatoryStore } from '../../observatory-store';
import { closeOpenEvidenceDetails } from './run-inspector.utils';
import { MAX_EVIDENCE_TEXT, currentManifest } from './run-records';

/** Blob.text(), with a FileReader fallback for environments without it. */
export function readBlobText(blob: Blob): Promise<string> {
  if (typeof blob.text === 'function') return blob.text();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
}

/**
 * Owner-disclosed captured content (OBS-P-15), one item at a time. Bytes are fetched only when
 * the owner opens a captured item, and released on close, run change, manifest change, closing
 * "Show all steps" and destroy. Carried over unchanged from the old run inspector.
 * Provided by the Steps tab.
 */
@Injectable()
export class RunEvidenceDisclosure {
  private readonly store = inject(ObservatoryStore);
  private readonly openId = signal<string | null>(null);
  private request = 0;

  readonly openEvidenceId = this.openId.asReadonly();
  readonly text = signal('');
  readonly imageUrl = signal<string | null>(null);

  isOpen(evidence: Pick<RunEvidenceManifest, 'evidenceId'>): boolean {
    return this.openId() === evidence.evidenceId;
  }

  /** The loaded bytes belong to this manifest and it is still the current captured object. */
  loadedMatches(evidence: RunEvidenceManifest): boolean {
    const loaded = this.store.selectedRunEvidence();
    const current = currentManifest(this.store.selectedRun().inspection, evidence.evidenceId);
    return Boolean(
      loaded && current && loaded.evidenceId === evidence.evidenceId
      && this.store.selectedRunEvidenceState() === 'ready'
      && isCurrentCapturedRunEvidenceManifest(current, loaded.manifest)
      && isCurrentCapturedRunEvidenceManifest(current, evidence),
    );
  }

  async toggle(event: Event, evidence: RunEvidenceManifest): Promise<void> {
    const details = event.target as HTMLDetailsElement;
    if (!details.open) {
      if (this.openId() === evidence.evidenceId) this.clear();
      return;
    }
    const request = ++this.request;
    this.openId.set(evidence.evidenceId);
    this.text.set('');
    this.revokeImageUrl();
    if (evidence.captureState !== 'captured') return;
    await this.store.loadRunEvidence(evidence);
    if (!this.isCurrent(request, evidence)) return;
    const loaded = this.store.selectedRunEvidence();
    if (!loaded || !isCurrentCapturedRunEvidenceManifest(currentManifest(this.store.selectedRun().inspection, evidence.evidenceId), loaded.manifest)) return;
    if (evidence.mediaClassification === 'text' || evidence.mediaClassification === 'structured') {
      const text = (await readBlobText(loaded.blob)).slice(0, MAX_EVIDENCE_TEXT);
      if (!this.isCurrent(request, evidence) || !isCurrentCapturedRunEvidenceManifest(currentManifest(this.store.selectedRun().inspection, evidence.evidenceId), loaded.manifest)) return;
      this.text.set(text);
    } else if (evidence.mediaClassification === 'image') {
      if (!this.isCurrent(request, evidence)) return;
      this.imageUrl.set(URL.createObjectURL(loaded.blob));
    }
  }

  /** "Close captured content": forget the open item and release its bytes. */
  clear(): void {
    this.request += 1;
    this.openId.set(null);
    this.text.set('');
    this.revokeImageUrl();
    this.store.clearRunEvidence();
  }

  /** Close every open item under `root`, then release the bytes. */
  closeAll(root: ParentNode | null): void {
    closeOpenEvidenceDetails(root as Parameters<typeof closeOpenEvidenceDetails>[0]);
    this.clear();
  }

  private revokeImageUrl(): void {
    const url = this.imageUrl();
    if (url) URL.revokeObjectURL(url);
    this.imageUrl.set(null);
  }

  private isCurrent(request: number, evidence: RunEvidenceManifest): boolean {
    const loaded = this.store.selectedRunEvidence();
    return request === this.request
      && this.openId() === evidence.evidenceId
      && loaded?.runId === this.store.selectedRunId()
      && isCurrentCapturedRunEvidenceManifest(currentManifest(this.store.selectedRun().inspection, evidence.evidenceId), evidence);
  }
}
