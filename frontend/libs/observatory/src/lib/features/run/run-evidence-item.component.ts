import { ChangeDetectionStrategy, Component, Input, computed, inject, signal } from '@angular/core';
import type { RunEvidenceManifest } from '@aura/observatory-api-client';
import { AuraPreferencesService, IconComponent, PillComponent, type AuraIconName } from '@aura/shared/ui';
import { ObservatoryStore } from '../../observatory-store';
import { RunEvidenceDisclosure } from './run-evidence-disclosure';
import { captureStateDescription, evidenceMetaLine, evidenceTitle, exactSizeTitle, notPreviewableText } from './run-steps.utils';
import { captureStateTone, captureStateWord } from './run-wording';

/** One captured item (OBS-P-15). Closed by default; opening it is the only thing that loads bytes. */
@Component({
  selector: 'obs-run-evidence-item',
  standalone: true,
  imports: [IconComponent, PillComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <details class="evidence-item" (toggle)="disclosure.toggle($event, evidenceValue())">
      <summary>
        <aura-icon class="kind" [name]="icon()" [size]="16" />
        <span class="title">{{ title() }}</span>
        <aura-pill [tone]="tone()">{{ stateWord() }}</aura-pill>
        <span class="meta" [attr.title]="exactSize()">{{ meta() }}</span>
      </summary>
      @if (disclosure.isOpen(evidenceValue())) {
        <div class="body">
          @if (evidenceValue().captureState === 'captured' && store.selectedRunEvidenceState() === 'loading') {
            <p class="note" role="status">Loading captured content…</p>
          } @else if (store.selectedRunEvidenceError() && store.selectedRunEvidenceState() === 'error') {
            <p class="error" role="alert">Couldn't load this item. Close it and open it again to retry.</p>
          } @else if (disclosure.loadedMatches(evidenceValue())) {
            @if (evidenceValue().mediaClassification === 'text' || evidenceValue().mediaClassification === 'structured') {
              <div class="preview-box" role="region" tabindex="0" [attr.aria-label]="title() + ', captured text, scrollable'">
                <pre class="preview">{{ disclosure.text() }}</pre>
              </div>
              <p class="note">Shown as plain text. Links and code in it never run.</p>
            } @else if (evidenceValue().mediaClassification === 'image' && disclosure.imageUrl()) {
              <img class="image" [src]="disclosure.imageUrl()" [alt]="title() + ', captured image'" />
            } @else {
              <p class="note">
                {{ notPreviewable() }}
                <span class="sr-only">Exact size: {{ exactSize() }}.</span>
              </p>
            }
          } @else if (evidenceValue().captureState !== 'captured') {
            <p class="note">{{ description() }}</p>
          }
          @if (prefs.showTechnicalDetails()) {
            <p class="tech">{{ evidenceValue().kind }} · {{ evidenceValue().mediaType }} · {{ evidenceValue().evidenceId }}</p>
          }
        </div>
      }
    </details>
  `,
  styles: [`
    :host { display: block; }
    .evidence-item { border-top: 1px solid var(--border); padding: var(--space-1) 0; }
    summary {
      align-items: center; border-radius: var(--r-sm); cursor: pointer; display: flex; flex-wrap: wrap;
      gap: var(--space-2); min-height: 36px; padding: var(--space-1) 0;
    }
    .kind { color: var(--accent-text); }
    .title { flex: 1 1 10rem; font: var(--text-label); min-width: 0; overflow-wrap: anywhere; }
    .meta { color: var(--text-muted); font: var(--text-meta); }
    .body { display: grid; gap: var(--space-2); padding: var(--space-2) 0 var(--space-2) var(--space-6); }
    .preview-box { background: var(--surface-sunken); border: 1px solid var(--border); border-radius: var(--r-sm); max-height: 180px; overflow: auto; }
    .preview { font-family: var(--font-mono); font-size: 13px; margin: 0; overflow-wrap: anywhere; padding: var(--space-3); white-space: pre-wrap; }
    .image { background: var(--surface-sunken); border: 1px solid var(--border); border-radius: var(--r-sm); display: block; max-height: 20rem; max-width: 100%; object-fit: contain; }
    .note, .tech { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    .tech { font-family: var(--font-mono); overflow-wrap: anywhere; }
    .error { color: var(--danger-text); font: var(--text-meta); margin: 0; }
    @media (max-width: 760px) {
      summary { min-height: 44px; }
      .body { padding-left: 0; }
    }
  `],
})
export class ObsRunEvidenceItemComponent {
  // Decorator input (not input()): the vitest JIT setup only sees decorator metadata.
  readonly evidenceValue = signal<RunEvidenceManifest>({} as RunEvidenceManifest);
  @Input({ required: true }) set evidence(value: RunEvidenceManifest) { this.evidenceValue.set(value); }

  protected readonly store = inject(ObservatoryStore);
  protected readonly disclosure = inject(RunEvidenceDisclosure);
  protected readonly prefs = inject(AuraPreferencesService);

  protected readonly title = computed(() => evidenceTitle(this.evidenceValue()));
  protected readonly stateWord = computed(() => captureStateWord(this.evidenceValue().captureState));
  protected readonly tone = computed(() => captureStateTone(this.evidenceValue().captureState));
  protected readonly meta = computed(() => evidenceMetaLine(this.evidenceValue()));
  protected readonly exactSize = computed(() => exactSizeTitle(this.evidenceValue()));
  protected readonly notPreviewable = computed(() => notPreviewableText(this.evidenceValue()));
  protected readonly description = computed(() => captureStateDescription(this.evidenceValue()));
  protected readonly icon = computed<AuraIconName>(() => {
    const media = this.evidenceValue().mediaClassification;
    return media === 'image' ? 'eye' : media === 'structured' ? 'list-checks' : media === 'document' ? 'paperclip' : 'file-text';
  });
}
