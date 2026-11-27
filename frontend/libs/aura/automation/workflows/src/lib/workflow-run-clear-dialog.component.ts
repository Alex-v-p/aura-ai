import { ChangeDetectionStrategy, Component, EventEmitter, Input, OnChanges, Output, SimpleChanges, computed, inject, signal } from '@angular/core';
import { AuraToastService, ButtonComponent, DialogComponent, StatusMessageComponent } from '@aura/shared/ui';
import { WorkflowStore, type WorkflowRunClearResult, type WorkflowRunClearScope } from './workflow-store';
import { RUN_CLEAR_PARTS, runPartLabel, runPartsSentence } from './workflow-run-words';

export interface WorkflowRunClearTarget { readonly instanceId: string; readonly version: number; readonly admittedAt: string | null; readonly when: string; readonly status: string | null }

/**
 * WF-21 "Clear this run?" (run view, every part ticked) and WF-15 "Clear the rest of this run?"
 * (Run history, only the parts still kept). Parts are cleared one call at a time, the run itself last.
 */
@Component({
  selector: 'aura-workflow-run-clear-dialog',
  standalone: true,
  imports: [DialogComponent, ButtonComponent, StatusMessageComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-dialog [open]="open" [title]="rest ? 'Clear the rest of this run?' : 'Clear this run?'" [description]="description()" [dismissible]="!busy()" (closed)="close()">
      <div class="clear-body">
        @if (problem(); as issue) {
          <aura-status-message [tone]="issue.unknown ? 'warning' : 'danger'" [title]="issue.title" live="assertive">
            <p>{{ issue.message }}</p>
            @if (issue.unknown) { <button auraButton type="button" size="sm" icon="refresh" [disabled]="refreshing()" (click)="refresh()">Refresh</button> }
          </aura-status-message>
        }
        <fieldset class="parts" [disabled]="busy()">
          <legend class="sr-only">{{ rest ? 'Parts still kept' : 'Parts of this run to clear' }}</legend>
          @for (part of parts(); track part.scope) {
            <label class="part" [class.is-on]="isChecked(part.scope)">
              <input type="checkbox" [checked]="isChecked(part.scope)" (change)="toggle(part.scope, $event)">
              <span><strong>{{ part.label }}</strong><span class="help">{{ part.help }}</span></span>
            </label>
          }
        </fieldset>
        <p class="note">{{ rest ? "This can't be undone." : 'If you clear the run itself but keep other parts, it stays in Run history as "Partly cleared" so you can clear the rest later. This can\\'t be undone.' }}</p>
      </div>
      <div dialogActions>
        <button auraButton type="button" [disabled]="busy()" (click)="close()">Cancel</button>
        <button auraButton type="button" variant="danger" icon="trash" [busy]="busy()" [disabled]="busy() || !selected().length || problem()?.unknown" (click)="confirm()">{{ busy() ? 'Clearing…' : 'Clear ' + selected().length + (selected().length === 1 ? ' part' : ' parts') }}</button>
      </div>
    </aura-dialog>
  `,
  styles: [`
    :host { display: contents; }
    .clear-body { display: flex; flex-direction: column; gap: var(--space-3); }
    .parts { border: 0; display: flex; flex-direction: column; gap: var(--space-2); margin: 0; min-width: 0; padding: 0; }
    .part { align-items: flex-start; background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-sm); cursor: pointer; display: grid; gap: 10px; grid-template-columns: 20px minmax(0, 1fr); min-height: 44px; padding: 10px 12px; box-sizing: border-box; }
    .part.is-on { background: var(--accent-subtle); border-color: var(--accent); }
    .part input { accent-color: var(--accent); height: 18px; margin: 2px 0 0; width: 18px; }
    .part strong { color: var(--text); display: block; font: var(--text-label); }
    .help { color: var(--text-muted); display: block; font: var(--text-meta); }
    .note { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    aura-status-message p { margin: 0 0 var(--space-2); }
    .sr-only { border: 0; clip: rect(0 0 0 0); height: 1px; margin: -1px; overflow: hidden; padding: 0; position: absolute; white-space: nowrap; width: 1px; }
  `],
})
export class WorkflowRunClearDialogComponent implements OnChanges {
  private readonly store = inject(WorkflowStore);
  private readonly toast = inject(AuraToastService);
  private readonly available = signal<ReadonlyArray<WorkflowRunClearScope>>([]);
  private readonly checked = signal<ReadonlySet<WorkflowRunClearScope>>(new Set());
  /** Parts that can be cleared. The run view passes all four; Run history passes the parts still kept. */
  @Input() scopes: ReadonlyArray<WorkflowRunClearScope> = [];
  @Input() open = false;
  @Input({ required: true }) workflowId = '';
  @Input({ required: true }) target: WorkflowRunClearTarget | null = null;
  /** "Clear the rest" wording (Run history, partly cleared run). */
  @Input() rest = false;
  @Output() readonly closed = new EventEmitter<void>();
  @Output() readonly finished = new EventEmitter<WorkflowRunClearResult>();

  readonly busy = signal(false);
  readonly refreshing = signal(false);
  readonly problem = signal<{ readonly title: string; readonly message: string; readonly unknown: boolean } | null>(null);
  readonly parts = computed(() => RUN_CLEAR_PARTS.filter((part) => this.available().includes(part.scope)));
  readonly selected = computed(() => this.parts().map((part) => part.scope).filter((scope) => this.checked().has(scope)));
  description(): string | null {
    const target = this.target; if (!target) return null;
    return this.rest ? `${target.when}. These parts are still kept.` : `${target.when}${target.status ? ` · ${target.status}` : ''}. Everything is ticked. Untick what you want to keep.`;
  }

  isChecked(scope: WorkflowRunClearScope): boolean { return this.checked().has(scope); }
  toggle(scope: WorkflowRunClearScope, event: Event): void { const on = Boolean((event.target as HTMLInputElement | null)?.checked); this.checked.update((current) => { const next = new Set(current); if (on) next.add(scope); else next.delete(scope); return next; }); }
  close(): void { if (!this.busy()) this.closed.emit(); }

  async refresh(): Promise<void> { this.refreshing.set(true); await this.store.reconcile(); this.refreshing.set(false); this.problem.set(null); }

  async confirm(): Promise<void> {
    const target = this.target; const scopes = this.selected();
    if (!target || !scopes.length || this.busy()) return;
    this.busy.set(true); this.problem.set(null);
    const result = await this.store.clearRunParts({ workflowId: this.workflowId, instanceId: target.instanceId, version: target.version, admittedAt: target.admittedAt }, scopes);
    this.busy.set(false);
    if (result.failed) {
      const done = result.cleared.length ? `Cleared: ${runPartsSentence(result.cleared)}. ` : '';
      this.available.update((current) => current.filter((scope) => !result.cleared.includes(scope)));
      this.problem.set(result.unknown
        ? { title: "We're not sure it worked", message: `${done}Aura lost contact while clearing ${runPartLabel(result.failed).toLowerCase()}. Refresh to see what is still kept before you try again.`, unknown: true }
        : { title: `Couldn't clear ${runPartLabel(result.failed).toLowerCase()}`, message: `${done}${result.message ?? 'Nothing else changed.'} Try again.`, unknown: false });
      if (result.cleared.length) this.finished.emit(result);
      return;
    }
    const stateGone = result.cleared.includes('terminal_instance_state');
    const stillKept = (stateGone || this.rest) && this.store.partlyClearedRuns().some((run) => run.instanceId === target.instanceId);
    this.toast.show({ tone: 'success', message: stillKept ? 'Run cleared. Some parts are still kept in Run history.' : stateGone || this.rest ? 'Run cleared.' : `${runPartsSentence(result.cleared).replace(/^./, (letter) => letter.toUpperCase())} cleared.` });
    this.finished.emit(result);
    this.closed.emit();
  }

  /** Every (re)open, a new run or new parts start from "everything ticked". */
  ngOnChanges(changes: SimpleChanges): void {
    const opened = changes['open'] && this.open && !changes['open'].previousValue;
    const newRun = changes['target'] && changes['target'].previousValue?.instanceId !== this.target?.instanceId;
    if (opened || newRun || changes['scopes']) { this.available.set(this.scopes ?? []); this.checked.set(new Set(this.scopes ?? [])); this.problem.set(null); }
  }

}
