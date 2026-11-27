import { ChangeDetectionStrategy, Component, EventEmitter, Input, OnChanges, Output, SimpleChanges, computed, inject, signal } from '@angular/core';
import { AuraToastService, BadgeComponent, ButtonComponent, DialogComponent, StatusMessageComponent } from '@aura/shared/ui';
import { RESEARCH_NO_ACCESS_MESSAGE, ResearchStore, type ResearchCancelTarget } from './research-store';
import { isActiveResearch, plural } from './research-view';

/** "Aura stops searching now. The 6 sources it already read are kept, …" (count unknown: without the number). */
export function stopDialogMessage(sourceCount: number | null): string {
  if (sourceCount === null || !Number.isFinite(sourceCount) || sourceCount < 0) return "Aura stops searching now. The sources it already read are kept, but you won't get a full report.";
  const kept = sourceCount === 1 ? 'is kept' : 'are kept';
  return `Aura stops searching now. The ${plural(sourceCount, 'source')} it already read ${kept}, but you won't get a full report.`;
}

/**
 * Stop this research? (RES-12). Open while `target` is set. Calls the store's idempotent stop
 * itself; on failure it stays open with "Aura couldn't stop it. It's still running." and the
 * danger button becomes "Try again". Emits closed(true) once the stop was accepted.
 */
@Component({
  selector: 'aura-research-stop-dialog',
  standalone: true,
  imports: [DialogComponent, ButtonComponent, StatusMessageComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-dialog [open]="!!target" title="Stop this research?" size="sm" [dismissible]="!store.saving()" (closed)="dismiss()">
      <div class="body">
        <p class="text">{{ message() }}</p>
        @if (denied()) {
          <aura-status-message tone="danger" live="assertive">{{ noAccess }}</aura-status-message>
        } @else if (failed()) {
          <aura-status-message tone="danger" live="assertive">Aura couldn't stop it. It's still running.</aura-status-message>
        }
      </div>
      <div dialogActions>
        <button auraButton type="button" variant="secondary" [disabled]="store.saving()" (click)="dismiss()">Keep running</button>
        @if (!denied()) {
          <button auraButton type="button" variant="danger" [busy]="store.saving()" [disabled]="store.saving()" (click)="confirm()">
            {{ store.saving() ? 'Stopping…' : failed() ? 'Try again' : 'Stop research' }}
          </button>
        }
      </div>
    </aura-dialog>
  `,
  styles: [`
    :host { display: contents; }
    .body { display: flex; flex-direction: column; gap: var(--space-4); }
    .text { color: var(--text-muted); margin: 0; overflow-wrap: anywhere; }
  `],
})
export class ResearchStopDialogComponent implements OnChanges {
  protected readonly store = inject(ResearchStore);
  /** Open while set. */
  @Input() target: ResearchCancelTarget | null = null;
  /** Sources already read, for the dialog copy; null when unknown. */
  @Input() sourceCount: number | null = null;
  /** true when the stop was accepted. */
  @Output() readonly closed = new EventEmitter<boolean>();

  protected readonly failed = signal(false);
  /** A 403: no access to this research. Name it and offer no retry. */
  protected readonly denied = signal(false);
  protected readonly noAccess = RESEARCH_NO_ACCESS_MESSAGE;
  private readonly count = signal<number | null>(null);
  protected readonly message = computed(() => stopDialogMessage(this.count()));

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['sourceCount']) this.count.set(this.sourceCount);
    if (changes['target'] && changes['target'].previousValue?.id !== changes['target'].currentValue?.id) { this.failed.set(false); this.denied.set(false); }
  }

  async confirm(): Promise<void> {
    const target = this.target;
    if (!target || this.store.saving()) return;
    this.failed.set(false);
    this.denied.set(false);
    const stopped = await this.store.cancelResearch(target);
    if (stopped) { this.closed.emit(true); return; }
    // A lost session is shown by the page's signed-out state; close instead of offering a retry.
    if (this.store.signedOut()) { this.closed.emit(false); return; }
    this.denied.set(this.store.errorFor('action') === RESEARCH_NO_ACCESS_MESSAGE);
    this.failed.set(true);
  }

  dismiss(): void {
    if (this.store.saving()) return;
    this.failed.set(false);
    this.denied.set(false);
    this.closed.emit(false);
  }
}

/**
 * Delete this research? (RES-13) for the selected research. When it has a linked report, a
 * checkbox also deletes it from Made by Aura (off by default). Calls store.delete itself;
 * success shows the "Research deleted." toast and emits closed(true); failure stays open with
 * "Deleting failed. Nothing changed." and "Try again".
 */
@Component({
  selector: 'aura-research-delete-dialog',
  standalone: true,
  imports: [DialogComponent, ButtonComponent, StatusMessageComponent, BadgeComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-dialog [open]="open" title="Delete this research?" size="sm" [dismissible]="!store.saving()" (closed)="dismiss()">
      <div class="body">
        <p class="text">The question, sources and excerpts are removed from Aura. You can't undo this.</p>
        @if (hasReport()) {
          <div class="choice">
            <input type="checkbox" class="check" id="research-delete-report" aria-describedby="research-delete-report-help"
              [checked]="alsoReport()" [disabled]="store.saving()" (change)="onAlsoReportChange($event)" />
            <div class="choice-text">
              <label class="choice-label" for="research-delete-report">Also delete the report saved in Made by Aura <aura-badge kind="new" /></label>
              <p class="help" id="research-delete-report-help">{{ reportHelp() }}</p>
            </div>
          </div>
        }
        @if (denied()) {
          <aura-status-message tone="danger" live="assertive">{{ noAccess }}</aura-status-message>
        } @else if (failed()) {
          <aura-status-message tone="danger" live="assertive">Deleting failed. Nothing changed.</aura-status-message>
        }
      </div>
      <div dialogActions>
        <button auraButton type="button" variant="secondary" [disabled]="store.saving()" (click)="dismiss()">Keep research</button>
        @if (!denied()) {
          <button auraButton type="button" variant="danger" [busy]="store.saving()" [disabled]="store.saving()" (click)="confirm()">
            {{ store.saving() ? 'Deleting…' : failed() ? 'Try again' : 'Delete research' }}
          </button>
        }
      </div>
    </aura-dialog>
  `,
  styles: [`
    :host { display: contents; }
    .body { display: flex; flex-direction: column; gap: var(--space-4); }
    .text { color: var(--text-muted); margin: 0; }
    .choice { align-items: flex-start; background: var(--surface-subtle); border: 1px solid var(--border); border-radius: var(--r-md); display: flex; gap: var(--space-3); padding: var(--space-3) var(--space-4); }
    .check { accent-color: var(--accent); flex: 0 0 auto; height: 20px; margin: 2px 0 0; width: 20px; }
    .choice-text { min-width: 0; }
    .choice-label { align-items: center; cursor: pointer; display: inline-flex; flex-wrap: wrap; font: var(--text-label); gap: var(--space-2); }
    .help { color: var(--text-muted); font: var(--text-meta); margin: var(--space-1) 0 0; overflow-wrap: anywhere; }
  `],
})
export class ResearchDeleteDialogComponent implements OnChanges {
  /** Checkbox "Also delete the report saved in Made by Aura". */
  onAlsoReportChange(event: Event): void {
    const target = event.target;
    if (target instanceof HTMLInputElement) this.alsoReport.set(target.checked);
  }
  protected readonly store = inject(ResearchStore);
  private readonly toast = inject(AuraToastService);
  @Input() open = false;
  /** true when the delete was accepted. */
  @Output() readonly closed = new EventEmitter<boolean>();

  protected readonly alsoReport = signal(false);
  protected readonly failed = signal(false);
  /** A 403: no access to this research. Name it and offer no retry. */
  protected readonly denied = signal(false);
  protected readonly noAccess = RESEARCH_NO_ACCESS_MESSAGE;
  /** Kept from when the dialog opened: the store clears the report while it deletes. */
  private readonly reportTitle = signal<string | null>(null);
  private readonly linked = signal(false);

  protected readonly hasReport = computed(() => {
    const selected = this.store.selected();
    return this.linked() || (isActiveResearch(selected) && (selected.artifactRefs?.length ?? 0) > 0);
  });
  protected readonly reportHelp = computed(() => {
    const title = this.reportTitle() ?? this.store.report()?.title ?? null;
    return title ? `"${title}". If you leave this off, the report stays.` : 'If you leave this off, the report stays.';
  });

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['open'] && this.open && !changes['open'].previousValue) {
      this.alsoReport.set(false);
      this.failed.set(false);
    this.denied.set(false);
      const selected = this.store.selected();
      this.linked.set(isActiveResearch(selected) && (selected.artifactRefs?.length ?? 0) > 0);
      this.reportTitle.set(this.store.report()?.title ?? null);
    }
  }

  async confirm(): Promise<void> {
    if (this.store.saving()) return;
    this.failed.set(false);
    this.denied.set(false);
    const deleted = await this.store.delete(this.hasReport() && this.alsoReport());
    if (deleted) {
      this.toast.show({ message: 'Research deleted.', tone: 'success' });
      this.closed.emit(true);
      return;
    }
    if (this.store.signedOut()) { this.closed.emit(false); return; }
    this.denied.set(this.store.errorFor('action') === RESEARCH_NO_ACCESS_MESSAGE);
    this.failed.set(true);
  }

  dismiss(): void {
    if (this.store.saving()) return;
    this.failed.set(false);
    this.denied.set(false);
    this.closed.emit(false);
  }
}
