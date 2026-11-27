import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import {
  AuraInputDirective,
  ButtonComponent,
  CardComponent,
  ErrorStateComponent,
  FieldComponent,
  PageComponent,
  PageHeaderComponent,
  SkeletonComponent,
  StatusMessageComponent,
} from '@aura/shared/ui';
import type { RetentionRequest } from '../../observatory-models';
import { ObservatoryStore } from '../../observatory-store';
import { formatCount } from '../../ui/obs-format';
import { ObsRefreshService } from '../../ui/obs-refresh';
import { browserTimeZone, localDateTimeToUtc } from '../charts/charts-query';
import { ObsCleanupConfirmDialogComponent } from './cleanup-confirm-dialog.component';
import { ObsQualityCleanupCardComponent } from './quality-cleanup-card.component';
import { PURGE_ALL_REQUEST, cutoffProblem, deleteBeforeRequest, retentionConfirm, retentionStartFailure, retentionView, utcDateLabel } from './storage-model';

/** Storage and cleanup (OBS-M-19, confirm OBS-M-20, quality data OBS-Q-16). Was: Retention. */
@Component({
  selector: 'obs-storage-page',
  standalone: true,
  imports: [
    AuraInputDirective, ButtonComponent, CardComponent, ErrorStateComponent, FieldComponent, PageComponent, PageHeaderComponent,
    SkeletonComponent, StatusMessageComponent, ObsCleanupConfirmDialogComponent, ObsQualityCleanupCardComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-page width="narrow">
      <aura-page-header eyebrow="More" title="Storage and cleanup"
        description="The Observatory keeps every record until you delete it. Deleting frees space but can't be undone." />

      <div class="overview">
        <aura-card>
          <div class="stored">
            @if (storedCount() !== null) {
              <p class="figure num">{{ storedText() }}</p>
            } @else if (store.snapshot().state === 'loading') {
              <aura-skeleton variant="line" width="12rem" height="32px" />
              <span class="sr-only">Loading the record count</span>
            } @else {
              <p class="figure small">Record count not available right now</p>
            }
            <p class="muted">Runs, steps, measurements and alerts. Kept until you delete them.</p>
          </div>
        </aura-card>
        <aura-card variant="flat">
          <h2 class="card-title">What's always kept</h2>
          <p class="muted">Cleanup never deletes: the list of parts of Aura and releases, your settings, sign-ins, and the log of every cleanup.</p>
        </aura-card>
      </div>

      <div id="storage-progress" class="progress" tabindex="-1">
      @switch (view().kind) {
        @case ('running') {
          <aura-status-message tone="info" [title]="runningTitle()">
            This can take a few minutes. Health and Problems refresh when it's done. You can leave this page.
          </aura-status-message>
        }
        @case ('done') {
          <aura-status-message tone="success" title="Cleanup finished">
            {{ doneMessage() }}
            <details class="tech"><summary>Advanced</summary><p class="mono">{{ doneTechnical() }}</p></details>
          </aura-status-message>
        }
        @case ('failed') {
          @if (!pending()) {
            <aura-error-state compact [headingLevel]="2" [title]="failure().title" [message]="failure().message" [details]="failure().reference"
              retryLabel="Retry cleanup" [retryable]="lastRequest() !== null" (retry)="retry()" />
          }
        }
      }
      </div>

      <aura-card>
        <section class="action-card" aria-labelledby="delete-older-title">
          <h2 id="delete-older-title" class="card-title">Delete older records</h2>
          <p class="muted">Keep recent history and remove everything before a date.</p>
          <div class="action">
            <aura-field label="Delete records from before" for="storage-cutoff" [help]="cutoffHelp()" [error]="cutoffError()">
              <input auraInput id="storage-cutoff" type="datetime-local" [value]="cutoffLocal()" [disabled]="running()" (input)="setCutoff($event)" />
            </aura-field>
            <button auraButton variant="danger" type="button" [disabled]="running() || !cutoffUtc() || !!cutoffError()" (click)="ask(deleteBefore())">Delete older records…</button>
          </div>
        </section>
      </aura-card>

      <aura-card>
        <section class="action-card" aria-labelledby="delete-all-title">
          <h2 id="delete-all-title" class="card-title">Delete everything</h2>
          <div class="action center">
            <p class="muted">{{ purgeText() }}</p>
            <button auraButton variant="danger" type="button" [disabled]="running()" (click)="ask(purgeAll)">Delete all records…</button>
          </div>
        </section>
      </aura-card>

      <obs-quality-cleanup-card />

      <details class="advanced">
        <summary>Advanced</summary>
        <p class="muted">Only one cleanup runs at a time. Views refresh by themselves when it finishes. The result of a cleanup is shown until you reload the page; there is no stored cleanup history here yet.</p>
      </details>
    </aura-page>

    @if (pending(); as request) {
      <obs-cleanup-confirm-dialog [open]="true" [config]="confirmFor(request)" [busy]="starting()" [error]="startError()"
        (closed)="closeDialog()" (confirmed)="run(request)" />
    }
  `,
  styles: [`
    :host { display: block; }
    .overview { display: grid; gap: var(--space-4); grid-template-columns: repeat(auto-fit, minmax(min(100%, 16rem), 1fr)); }
    .stored { display: flex; flex-direction: column; gap: var(--space-1); }
    .figure { font-size: 28px; font-weight: 700; line-height: 1.2; margin: 0; }
    .figure.small { font: var(--text-card-title); }
    .card-title { font: var(--text-card-title); margin: 0; }
    .muted { color: var(--text-muted); margin: var(--space-1) 0 0; max-width: 65ch; }
    .action-card { display: flex; flex-direction: column; gap: var(--space-2); }
    .action { align-items: flex-end; display: flex; flex-wrap: wrap; gap: var(--space-3); justify-content: space-between; margin-top: var(--space-2); }
    .action.center { align-items: center; margin-top: 0; }
    .action.center .muted { flex: 1 1 20rem; margin: 0; }
    .action aura-field { flex: 1 1 16rem; }
    .tech { margin-top: var(--space-2); }
    .tech summary, .advanced summary { border-radius: var(--r-sm); cursor: pointer; font: var(--text-label); min-height: 24px; }
    .mono { font-family: var(--font-mono); font-size: 13px; margin: var(--space-2) 0 0; overflow-wrap: anywhere; }
    .progress { display: block; }
    .progress:empty { display: none; }
    .progress:focus { outline: none; }
    .advanced { border-top: 1px solid var(--border); padding-top: var(--space-4); }
    @media (max-width: 760px) { .action button { width: 100%; } }
    @media (pointer: coarse) { .tech summary, .advanced summary { align-items: center; display: flex; min-height: 44px; } }
  `],
})
export class ObsStoragePageComponent {
  readonly store = inject(ObservatoryStore);
  private readonly refresh = inject(ObsRefreshService);
  readonly purgeAll = PURGE_ALL_REQUEST;
  readonly timeZone = browserTimeZone();

  readonly cutoffLocal = signal('');
  readonly cutoffUtc = computed(() => localDateTimeToUtc(this.cutoffLocal()));
  readonly cutoffHelp = computed(() => {
    const utc = this.cutoffUtc();
    const zone = `Your time (${this.timeZone}).`;
    return utc ? `${zone} That's ${utcDateLabel(utc)}. How many records that removes is shown when it's done.` : `${zone} Pick a date and time first.`;
  });
  readonly cutoffError = computed(() => cutoffProblem(this.cutoffUtc()));
  readonly pending = signal<RetentionRequest | null>(null);
  readonly lastRequest = signal<RetentionRequest | null>(null);
  readonly starting = signal(false);
  readonly startError = signal<string | null>(null);

  readonly storedCount = computed(() => this.store.snapshot().overview?.observationCount ?? null);
  readonly storedText = computed(() => { const count = this.storedCount(); return count === null ? '' : `${formatCount(count)} ${count === 1 ? 'record' : 'records'} stored`; });
  readonly purgeText = computed(() => {
    const count = this.storedCount();
    const what = count === null ? 'Removes every stored record.' : `Removes all ${formatCount(count)} stored records.`;
    return `${what} Health, Problems and Activity charts start empty again. Quality check data is kept.`;
  });
  readonly running = computed(() => this.store.retention().running || this.starting());
  /** Set once this page saw the cleanup running, so a later status error reads "lost track". */
  private readonly sawRunning = signal(false);
  readonly view = computed(() => retentionView(this.store.retention(), this.lastRequest(), this.sawRunning()));
  readonly runningTitle = computed(() => { const view = this.view(); return view.kind === 'running' ? view.title : ''; });
  readonly doneMessage = computed(() => { const view = this.view(); return view.kind === 'done' ? view.message : ''; });
  readonly doneTechnical = computed(() => { const view = this.view(); return view.kind === 'done' ? view.technical : ''; });
  readonly failure = computed(() => { const view = this.view(); return view.kind === 'failed' ? view.copy : { title: '', message: '', reference: '' }; });

  constructor() {
    effect(() => { if (this.store.retention().running) untracked(() => this.sawRunning.set(true)); });
    let lastRevision = this.refresh.revision();
    effect(() => {
      const revision = this.refresh.revision();
      if (revision === lastRevision) return;
      lastRevision = revision;
      untracked(() => void this.store.load().finally(() => this.refresh.settled()));
    });
  }

  setCutoff(event: Event): void { this.cutoffLocal.set((event.target as HTMLInputElement).value); }
  deleteBefore(): RetentionRequest { return deleteBeforeRequest(this.cutoffUtc() ?? ''); }
  confirmFor(request: RetentionRequest) { return retentionConfirm(request, this.storedCount()); }

  ask(request: RetentionRequest): void {
    if (this.running()) return;
    if (request.action === 'delete_before' && !request.cutoff) return;
    this.startError.set(null);
    this.pending.set(request);
  }

  retry(): void { const request = this.lastRequest(); if (request) this.ask(request); }

  closeDialog(): void { if (!this.starting()) { this.pending.set(null); this.startError.set(null); } }

  /** Start the cleanup. The dialog closes once it has started; a start failure stays in the dialog. */
  async run(request: RetentionRequest): Promise<void> {
    if (this.starting()) return;
    this.starting.set(true);
    this.startError.set(null);
    this.sawRunning.set(false);
    this.lastRequest.set(request);
    try {
      await this.store.createRetention(request);
    } finally {
      this.starting.set(false);
    }
    const state = this.store.retention();
    if (!state.action && !state.running && state.error) {
      this.startError.set(retentionStartFailure(state.error));
      return;
    }
    this.pending.set(null);
    // The opener is disabled while the cleanup runs, so move focus to the progress notice.
    setTimeout(() => document.getElementById('storage-progress')?.focus(), 0);
  }
}
