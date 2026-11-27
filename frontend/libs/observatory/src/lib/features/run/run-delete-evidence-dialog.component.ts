import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output, computed, effect, inject, signal, untracked } from '@angular/core';
import type { RunEvidenceManifest } from '@aura/observatory-api-client';
import { ButtonComponent, DialogComponent, IconComponent } from '@aura/shared/ui';
import { ObservatoryStore } from '../../observatory-store';
import { deleteSummary } from './run-steps.utils';

/** "Delete the captured content of this run?" (OBS-P-16). Replaces the old window.confirm. */
@Component({
  selector: 'obs-run-delete-evidence-dialog',
  standalone: true,
  imports: [ButtonComponent, DialogComponent, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-dialog
      [open]="openValue()"
      role="alertdialog"
      size="sm"
      title="Delete the captured content of this run?"
      [dismissible]="!deleting()"
      (closed)="closed.emit()"
    >
      <p class="lead">{{ summary().sentence }}</p>
      <ul class="facts">
        <li><aura-icon name="trash" [size]="16" /><span><strong>Removed:</strong> {{ summary().keptCount }} kept {{ summary().keptCount === 1 ? 'item' : 'items' }}</span></li>
        <li><aura-icon name="circle-check" [size]="16" /><span><strong>Stays:</strong> the steps, timings and status of the run</span></li>
        <li><aura-icon name="folder" [size]="16" /><span>Your files in Aura are not touched</span></li>
      </ul>
      @if (deleting()) {
        <p class="status" role="status">Deletion in progress</p>
      } @else if (failed()) {
        <p class="error" role="alert">Couldn't delete the captured content. Nothing was removed. Try again in a moment.</p>
      }
      <div dialogActions>
        <button auraButton type="button" [disabled]="deleting()" (click)="closed.emit()">Cancel</button>
        <button auraButton variant="danger" type="button" [busy]="deleting()" [disabled]="deleting()" (click)="confirm()">
          {{ deleting() ? 'Deleting…' : 'Delete captured content' }}
        </button>
      </div>
    </aura-dialog>
  `,
  styles: [`
    p { margin: 0; }
    .lead { margin-bottom: var(--space-4); }
    .facts { display: grid; gap: var(--space-2); list-style: none; margin: 0; padding: 0; }
    .facts li { align-items: flex-start; display: flex; gap: var(--space-2); }
    .facts aura-icon { color: var(--text-muted); margin-top: 3px; }
    .status { color: var(--text-muted); font: var(--text-meta); margin-top: var(--space-3); }
    .error { color: var(--danger-text); font: var(--text-meta); margin-top: var(--space-3); }
  `],
})
export class ObsRunDeleteEvidenceDialogComponent {
  // Decorator inputs (not input()): the vitest JIT setup only sees decorator metadata.
  readonly openValue = signal(false);
  readonly manifestsValue = signal<ReadonlyArray<RunEvidenceManifest>>([]);
  @Input() set open(value: boolean) { this.openValue.set(value); }
  @Input() set manifests(value: ReadonlyArray<RunEvidenceManifest>) { this.manifestsValue.set(value); }
  @Output() readonly closed = new EventEmitter<void>();

  private readonly store = inject(ObservatoryStore);
  private readonly attempted = signal(false);

  protected readonly summary = computed(() => deleteSummary(this.manifestsValue()));
  protected readonly deleting = computed(() => this.store.selectedRunEvidenceState() === 'deleting');
  protected readonly failed = computed(() => this.attempted() && this.store.selectedRunEvidenceState() === 'error');

  constructor() {
    effect(() => {
      if (!this.openValue()) untracked(() => this.attempted.set(false));
    });
  }

  protected async confirm(): Promise<void> {
    this.attempted.set(true);
    await this.store.deleteRunEvidence();
    const state = this.store.selectedRunEvidenceState();
    if (state === 'deleted' || state === 'deleting') this.closed.emit();
  }
}
