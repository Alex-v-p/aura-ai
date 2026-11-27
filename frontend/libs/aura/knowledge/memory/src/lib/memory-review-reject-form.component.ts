import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output, computed, signal } from '@angular/core';
import { AuraInputDirective, ButtonComponent, FieldComponent, SegmentedComponent, StatusMessageComponent, type AuraSegmentedOption } from '@aura/shared/ui';
import { DEFAULT_REJECT_REASON, REJECT_REASONS, REJECT_REASON_MAX, rejectReason } from './memory-review-labels';

let nextRejectId = 0;

/**
 * Don't keep (MEM-21). Core needs a reason, so 'Not worth keeping' is preselected and one click
 * is enough; the chip label (plus the optional note) is the reason sent.
 */
@Component({
  selector: 'aura-memory-review-reject-form',
  standalone: true,
  imports: [AuraInputDirective, ButtonComponent, FieldComponent, SegmentedComponent, StatusMessageComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form class="aura-card form" [attr.aria-labelledby]="id + '-h'" [attr.aria-busy]="saving ? 'true' : null" (submit)="submit($event)">
      <h3 class="title" [id]="id + '-h'">Don't keep this?</h3>
      @if (error) {
        <aura-status-message tone="danger" live="assertive" title="Couldn't remove this suggestion"><p class="banner-text">{{ error }} It's still in To review.</p></aura-status-message>
      }
      <div class="group">
        <p class="legend" aria-hidden="true">Why not?</p>
        <aura-segmented label="Why not?" [name]="id + '-reason'" [options]="reasonOptions" [value]="reason()" (valueChange)="reason.set($event)" />
        <p class="muted">Helps Aura suggest better.</p>
      </div>
      <aura-field label="Note" [for]="id + '-note'" optional>
        <input auraInput [id]="id + '-note'" #note placeholder="Anything to add" [attr.maxlength]="noteMax()" [value]="noteText()" (input)="noteText.set(note.value)" />
      </aura-field>
      <div class="actions">
        <button auraButton type="button" variant="ghost" size="sm" [disabled]="saving" (click)="cancelled.emit()">Cancel</button>
        <button auraButton type="submit" variant="secondary" size="sm" [busy]="saving" [disabled]="saving">{{ saving ? 'Removing…' : error ? 'Try again' : "Don't keep" }}</button>
      </div>
    </form>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .form { display: flex; flex-direction: column; gap: var(--space-4); }
    .title { font: var(--text-card-title); margin: 0; }
    .banner-text { margin: 0; }
    .group { display: flex; flex-direction: column; gap: var(--space-1); min-width: 0; }
    .legend { font: var(--text-label); margin: 0 0 var(--space-1); }
    .muted { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    .actions { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-2); justify-content: space-between; }
  `],
})
export class MemoryReviewRejectFormComponent {
  @Input() saving = false;
  @Input() error: string | null = null;
  @Output() readonly confirmed = new EventEmitter<string>();
  @Output() readonly cancelled = new EventEmitter<void>();

  readonly id = `memory-reject-${nextRejectId++}`;
  readonly reasonOptions: ReadonlyArray<AuraSegmentedOption> = REJECT_REASONS.map((reason) => ({ value: reason, label: reason }));
  readonly reason = signal(DEFAULT_REJECT_REASON);
  /** Core keeps 64 characters: "<reason>: <note>". */
  readonly noteMax = computed(() => REJECT_REASON_MAX - this.reason().length - 2);
  readonly noteText = signal('');

  submit(event: Event): void {
    event.preventDefault();
    if (!this.saving) this.confirmed.emit(rejectReason(this.reason(), this.noteText()));
  }
}
