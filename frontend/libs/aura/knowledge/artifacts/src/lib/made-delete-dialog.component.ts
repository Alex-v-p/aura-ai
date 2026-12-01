import { ChangeDetectionStrategy, Component, ElementRef, EventEmitter, Input, OnChanges, Output, SimpleChanges, ViewChild, booleanAttribute, inject, signal } from '@angular/core';
import { AuraToastService, ButtonComponent, DialogComponent, IconComponent } from '@aura/shared/ui';
import type { ActiveGeneratedArtifactDetail } from './artifacts-models';
import { ArtifactsStore } from './artifacts-store';
import { kindNoun, madeFrom } from './artifacts-view';

/** The body sentence of the delete confirmation (MADE-06), honest about versions and origin. */
export function deleteDialogBody(detail: ActiveGeneratedArtifactDetail, versionCount: number): string {
  const noun = kindNoun(detail.kind);
  const versions = versionCount <= 1
    ? `Aura removes this ${noun}.`
    : versionCount === 2
      ? `Aura removes this ${noun} and both of its versions.`
      : `Aura removes this ${noun} and all ${versionCount} of its versions.`;
  const origin = madeFrom(detail);
  const originSentence = origin?.kind === 'research'
    ? ' The research it came from stays.'
    : origin?.kind === 'chat' ? ' The chat it came from stays.' : '';
  return `${versions}${originSentence} You can't undo this.`;
}

/**
 * "Delete this item?" (MADE-06). Keep it / Escape close it; Delete runs the store command.
 * A refused delete ("Deleting failed. Nothing changed.") or an unanswered one ("Aura couldn't
 * confirm…", same idempotency key on retry) keeps the dialog open with "Try again"; a pending or finished
 * delete closes it with a toast (the page then shows the deleted placeholder).
 */
@Component({
  selector: 'aura-made-delete-dialog',
  standalone: true,
  imports: [DialogComponent, ButtonComponent, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-dialog [open]="open" role="alertdialog" size="sm" [title]="heading()" [dismissible]="!store.saving()" (closed)="dismiss()">
      <p class="body">{{ body() }}</p>
      @if (problem(); as kind) {
        <p class="error" role="alert"><aura-icon name="circle-alert" [size]="16" />{{ kind === 'unknown' ? UNKNOWN_TEXT : FAILED_TEXT }}</p>
      }
      <div dialogActions>
        <button auraButton type="button" variant="secondary" #keepButton data-testid="keep" [disabled]="store.saving()" (click)="dismiss()">Keep it</button>
        <button auraButton type="button" variant="danger" data-testid="delete" [disabled]="store.saving()" [busy]="store.saving()" (click)="confirm()">{{ deleteLabel() }}</button>
      </div>
    </aura-dialog>
  `,
  styles: [`
    :host { display: contents; }
    .body { font: var(--text-body); margin: 0; overflow-wrap: anywhere; }
    .error { align-items: flex-start; color: var(--danger-text); display: flex; font: var(--text-label); gap: 6px; margin: 12px 0 0; }
    .error aura-icon { margin-top: 2px; }
  `],
})
export class MadeDeleteDialogComponent implements OnChanges {
  protected readonly store = inject(ArtifactsStore);
  private readonly toast = inject(AuraToastService);

  @Input({ transform: booleanAttribute }) open = false;
  @Input({ required: true }) detail!: ActiveGeneratedArtifactDetail;
  @Output() readonly closed = new EventEmitter<void>();

  /** 'failed': the server refused, nothing changed. 'unknown': no answer, so Aura can't say. */
  readonly problem = signal<'failed' | 'unknown' | null>(null);
  readonly FAILED_TEXT = 'Deleting failed. Nothing changed.';
  readonly UNKNOWN_TEXT = "Aura couldn't confirm the delete. Try again; it won't delete twice.";

  /** "Keep it" takes initial focus (the safe choice) instead of the dialog's close button. */
  @ViewChild('keepButton', { read: ElementRef }) private keepButton?: ElementRef<HTMLButtonElement>;

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['open'] && this.open && !changes['open'].previousValue) {
      this.problem.set(null);
      setTimeout(() => this.keepButton?.nativeElement.focus(), 0);
    }
    if (changes['detail'] && !changes['detail'].firstChange && changes['detail'].previousValue?.id !== this.detail?.id) this.problem.set(null);
  }

  heading(): string { return `Delete "${this.detail.title}"?`; }

  body(): string {
    const versions = this.store.revisions().length || this.detail.currentRevision;
    return deleteDialogBody(this.detail, versions);
  }

  deleteLabel(): string {
    if (this.store.saving()) return 'Deleting…';
    return this.problem() ? 'Try again' : 'Delete';
  }

  dismiss(): void {
    if (this.store.saving()) return;
    this.closed.emit();
  }

  async confirm(): Promise<void> {
    if (this.store.saving()) return;
    this.problem.set(null);
    const noun = kindNoun(this.detail.kind);
    const outcome = await this.store.delete();
    if (outcome === 'deleted') {
      this.toast.show({ message: 'Deleted.' });
      this.closed.emit();
    } else if (outcome === 'pending') {
      this.toast.show({ message: `Deleting the ${noun}…` });
      this.closed.emit();
    } else if (this.store.noAccess()) {
      // 403: the drawer now says "You don't have access to this item"; nothing to retry here.
      this.closed.emit();
    } else if (!this.store.signedOut()) {
      this.problem.set(outcome === 'unknown' ? 'unknown' : 'failed');
    }
  }
}
