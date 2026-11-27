import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output } from '@angular/core';
import type { EvaluationResult } from '@aura/observatory-api-client';
import { AuraInputDirective, ButtonComponent, FieldComponent } from '@aura/shared/ui';
import { runLabel } from './experiment-labels';
import { resultBindingSummary, type VariantDraft } from './experiment-requests';
import { eventValue } from './experiments-page-helpers';

/**
 * One "Version N" card of the new experiment form (OBS-Q-20) with its inline remove confirm
 * (OBS-Q-21: "Remove version 3? You can add it back with the same check run.").
 */
@Component({
  selector: 'obs-new-experiment-version',
  standalone: true,
  imports: [AuraInputDirective, ButtonComponent, FieldComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fieldset class="card" [attr.aria-invalid]="error ? 'true' : null">
      <legend class="sr-only">Version {{ index + 1 }}</legend>
      <div class="head">
        <h3 aria-hidden="true">Version {{ index + 1 }}</h3>
        <button
          auraButton
          type="button"
          size="sm"
          variant="ghost"
          icon="trash"
          [disabled]="!canRemove"
          [attr.aria-label]="'Remove version ' + (index + 1)"
          (click)="removeRequested.emit(index)"
        >Remove</button>
      </div>
      <div class="fields">
        <aura-field label="Version name" [for]="idBase + '-name'" help="Short, no spaces. Like current-gpt5." [error]="error">
          <input
            auraInput
            [id]="idBase + '-name'"
            autocomplete="off"
            spellcheck="false"
            [value]="draft.variantId"
            (input)="changed.emit({ index, patch: { variantId: value($event).trim() } })"
          />
        </aura-field>
        <aura-field label="Based on check run" [for]="idBase + '-run'" help="Model, prompt and settings are copied from this run.">
          <select
            auraInput
            [id]="idBase + '-run'"
            (change)="changed.emit({ index, patch: { sourceResultId: value($event) } })"
          >
            <option value="" [selected]="!draft.sourceResultId">Pick a finished check run</option>
            @for (result of results; track result.resultId) {
              <option [value]="result.resultId" [selected]="result.resultId === draft.sourceResultId">{{ runLabel(result) }}</option>
            }
          </select>
        </aura-field>
      </div>
      @if (selectedResult(); as result) {
        <p class="summary">{{ resultBindingSummary(result) }}</p>
      }
      @if (confirming) {
        <div class="confirm" role="group" [attr.aria-labelledby]="idBase + '-confirm'">
          <p [id]="idBase + '-confirm'"><strong>Remove version {{ index + 1 }}?</strong> You can add it back with the same check run.</p>
          <div class="confirm-actions">
            <button auraButton type="button" size="sm" variant="danger" (click)="removeConfirmed.emit(index)">Remove version</button>
            <button auraButton type="button" size="sm" variant="secondary" (click)="removeCancelled.emit()">Keep it</button>
          </div>
        </div>
      }
    </fieldset>
  `,
  styles: [`
    :host { display: block; }
    .card { background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-md); margin: 0; min-width: 0; padding: var(--space-4); }
    .card[aria-invalid='true'] { border-color: var(--danger); }
    .head { align-items: center; display: flex; justify-content: space-between; gap: var(--space-2); margin-bottom: var(--space-3); }
    h3 { font: var(--text-card-title); margin: 0; }
    .fields { display: grid; gap: var(--space-3) var(--space-4); grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .summary { color: var(--text-muted); font: var(--text-meta); margin: var(--space-3) 0 0; overflow-wrap: anywhere; }
    .confirm { background: var(--warning-surface); border-radius: var(--r-sm); color: var(--warning-text); margin-top: var(--space-3); padding: var(--space-3) var(--space-4); }
    .confirm p { margin: 0 0 var(--space-2); }
    .confirm-actions { display: flex; flex-wrap: wrap; gap: var(--space-2); }
    @media (max-width: 760px) { .fields { grid-template-columns: minmax(0, 1fr); } }
  `],
})
export class ObsNewExperimentVersionComponent {
  readonly value = eventValue;
  @Input({ required: true }) index = 0;
  @Input({ required: true }) draft: VariantDraft = { variantId: '', sourceResultId: '' };
  @Input() results: readonly EvaluationResult[] = [];
  @Input() canRemove = false;
  @Input() confirming = false;
  @Input() error: string | null = null;
  /** Only the edited field, merged by the page (so quick edits never overwrite each other). */
  @Output() readonly changed = new EventEmitter<{ index: number; patch: Partial<VariantDraft> }>();
  @Output() readonly removeRequested = new EventEmitter<number>();
  @Output() readonly removeConfirmed = new EventEmitter<number>();
  @Output() readonly removeCancelled = new EventEmitter<void>();

  readonly runLabel = runLabel;
  readonly resultBindingSummary = resultBindingSummary;

  get idBase(): string { return `exp-version-${this.index}`; }
  selectedResult(): EvaluationResult | null { return this.results.find((item) => item.resultId === this.draft.sourceResultId) ?? null; }
}
