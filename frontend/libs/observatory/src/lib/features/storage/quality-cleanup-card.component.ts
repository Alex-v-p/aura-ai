import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { AuraInputDirective, ButtonComponent, CardComponent, FieldComponent, StatusMessageComponent } from '@aura/shared/ui';
import { EvaluationWorkspaceStore } from '../evaluation/evaluation-workspace.store';
import { browserTimeZone, localDateTimeToUtc } from '../charts/charts-query';
import { ObsCleanupConfirmDialogComponent } from './cleanup-confirm-dialog.component';
import { cutoffProblem, qualityConfirm, qualityDeletionView, utcDateLabel } from './storage-model';

type Pending = { readonly scope: 'cutoff' | 'purge_all'; readonly cutoff: string | null };

/**
 * Quality check data cleanup (OBS-Q-16) on Storage and cleanup. Uses the evaluation store's
 * deletion API: delete before a date (confirm), delete all (typed confirm).
 */
@Component({
  selector: 'obs-quality-cleanup-card',
  standalone: true,
  imports: [AuraInputDirective, ButtonComponent, CardComponent, FieldComponent, StatusMessageComponent, ObsCleanupConfirmDialogComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-card>
      <section class="card" aria-labelledby="quality-data-title">
        <div>
          <h2 id="quality-data-title">Quality check data</h2>
          <p class="muted">Results, scores and check files. Check data stays until you delete it. Suites, judges, baselines and the audit history are never deleted here.</p>
          <p class="muted small">How many records and files a cleanup removes is shown when it's done.</p>
        </div>

        <div id="quality-progress" class="progress" tabindex="-1">
        @switch (view().kind) {
          @case ('running') {
            <aura-status-message tone="info" [title]="runningTitle()">This can take a few minutes. Quality refreshes when it's done.</aura-status-message>
          }
          @case ('done') {
            <aura-status-message tone="success" title="Check data cleaned up">
              {{ doneMessage() }}
              <details class="tech"><summary>Advanced</summary><p class="mono">{{ technical() }}</p></details>
            </aura-status-message>
          }
          @case ('failed') {
            <aura-status-message tone="danger" title="The cleanup stopped">
              {{ failedMessage() }}
              <details class="tech"><summary>Details</summary><p class="mono">{{ technical() }}</p></details>
            </aura-status-message>
          }
        }
        </div>
        @if (requestError()) {
          <aura-status-message tone="danger" title="Nothing was deleted" live="assertive">{{ requestError() }}</aura-status-message>
        }

        <div class="action">
          <aura-field label="Delete check data from before" for="quality-cutoff" [help]="cutoffHelp()" [error]="cutoffError()">
            <input auraInput id="quality-cutoff" type="datetime-local" [value]="cutoffLocal()" [disabled]="busy()" (input)="setCutoff($event)" />
          </aura-field>
          <button auraButton type="button" variant="danger" [disabled]="busy() || !cutoffUtc() || !!cutoffError()" (click)="ask('cutoff')">
            {{ busyAction() === 'delete:cutoff' ? 'Deleting…' : 'Delete older check data' }}
          </button>
        </div>

        <div class="action all">
          <div>
            <h3>Delete all check data</h3>
            <p class="muted">Every result, score and file from all check runs.</p>
          </div>
          <button auraButton type="button" variant="danger" [disabled]="busy()" (click)="ask('purge_all')">
            {{ busyAction() === 'delete:purge_all' ? 'Deleting all…' : 'Delete all check data' }}
          </button>
        </div>
      </section>
    </aura-card>

    @if (pending()) {
      <obs-cleanup-confirm-dialog [open]="true" [config]="confirmConfig()" [busy]="confirming()" [error]="null"
        (closed)="closeDialog()" (confirmed)="run()" />
    }
  `,
  styles: [`
    :host { display: block; }
    .card { display: flex; flex-direction: column; gap: var(--space-4); }
    h2 { font: var(--text-card-title); margin: 0; }
    h3 { font: var(--text-label); margin: 0; }
    .muted { color: var(--text-muted); margin: var(--space-1) 0 0; max-width: 65ch; }
    .small { font: var(--text-meta); }
    .action { align-items: flex-end; border-top: 1px solid var(--border); display: flex; flex-wrap: wrap; gap: var(--space-3); justify-content: space-between; padding-top: var(--space-4); }
    .action aura-field { flex: 1 1 16rem; }
    .action.all { align-items: center; }
    .progress { display: block; }
    .progress:empty { display: none; }
    .progress:focus { outline: none; }
    .tech { margin-top: var(--space-2); }
    .tech summary { cursor: pointer; font: var(--text-label); min-height: 24px; }
    .mono { font-family: var(--font-mono); font-size: 13px; margin: var(--space-2) 0 0; overflow-wrap: anywhere; }
    @media (max-width: 760px) { .action button { width: 100%; } }
  `],
})
export class ObsQualityCleanupCardComponent {
  private readonly store = inject(EvaluationWorkspaceStore);
  readonly timeZone = browserTimeZone();
  readonly cutoffLocal = signal('');
  readonly cutoffUtc = computed(() => localDateTimeToUtc(this.cutoffLocal()));
  readonly cutoffHelp = computed(() => { const utc = this.cutoffUtc(); return utc ? `Your time (${this.timeZone}). That's ${utcDateLabel(utc)}.` : `Your time (${this.timeZone}). Pick a date and time first.`; });
  readonly cutoffError = computed(() => cutoffProblem(this.cutoffUtc()));
  readonly pending = signal<Pending | null>(null);
  readonly confirming = signal(false);
  readonly requestError = signal<string | null>(null);
  readonly busyAction = computed(() => this.store.busyAction());
  readonly busy = computed(() => this.busyAction() !== null || this.confirming());
  readonly view = computed(() => qualityDeletionView(this.store.data().deletion ?? null));
  readonly runningTitle = computed(() => { const view = this.view(); return view.kind === 'running' ? view.title : ''; });
  readonly doneMessage = computed(() => { const view = this.view(); return view.kind === 'done' ? view.message : ''; });
  readonly failedMessage = computed(() => { const view = this.view(); return view.kind === 'failed' ? view.message : ''; });
  readonly technical = computed(() => { const view = this.view(); return view.kind === 'done' || view.kind === 'failed' ? view.technical : ''; });
  readonly confirmConfig = computed(() => { const pending = this.pending(); return qualityConfirm(pending?.scope ?? 'purge_all', pending?.cutoff ?? null); });

  closeDialog(): void { if (!this.confirming()) this.pending.set(null); }

  setCutoff(event: Event): void { this.cutoffLocal.set((event.target as HTMLInputElement).value); }

  ask(scope: 'cutoff' | 'purge_all'): void {
    const cutoff = scope === 'cutoff' ? this.cutoffUtc() : null;
    if (scope === 'cutoff' && !cutoff) return;
    this.requestError.set(null);
    this.pending.set({ scope, cutoff });
  }

  async run(): Promise<void> {
    const pending = this.pending();
    if (!pending || this.confirming()) return;
    this.confirming.set(true);
    try {
      if (pending.scope === 'cutoff' && pending.cutoff) await this.store.delete('cutoff', undefined, pending.cutoff);
      else await this.store.delete('purge_all');
    } catch (error) {
      this.requestError.set(error instanceof Error && /already in progress/i.test(error.message)
        ? 'Another check data cleanup is already running. Wait for it to finish, then try again.'
        : "The Observatory didn't answer. Try again in a moment.");
    } finally {
      this.confirming.set(false);
      this.pending.set(null);
    }
    // The opener is disabled while the cleanup runs, so move focus to the progress notice.
    setTimeout(() => document.getElementById('quality-progress')?.focus(), 0);
  }
}
