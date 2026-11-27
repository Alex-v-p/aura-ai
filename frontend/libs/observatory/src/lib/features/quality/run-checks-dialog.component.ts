import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output, computed, effect, inject, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import type { EvaluationDataset, EvaluationSuite } from '@aura/observatory-api-client';
import {
  AuraInputDirective,
  AuraToastService,
  ButtonComponent,
  DialogComponent,
  FieldComponent,
  SkeletonComponent,
  StatusMessageComponent,
} from '@aura/shared/ui';
import { EvaluationWorkspaceStore } from '../evaluation/evaluation-workspace.store';
import { admissionReasonPlain, admissionSummary, shortId, suiteLabel } from './quality-wording';
import {
  EMPTY_RUNNER,
  RUNNER_FIELDS,
  isSuiteMember,
  judgeKey,
  judgeLabel,
  newestJobForSuite,
  orderJudges,
  runnerBindings,
  runnerErrors,
  runnerFromBindings,
  runnerFromJob,
  suiteKey,
  type RunnerField,
  type RunnerFields,
} from './run-checks-form';

/**
 * "Run checks now" (OBS-Q-06, board W2ObsQRunChecks): pick a check suite and judge, optionally
 * adjust the 8 runner details, start. Start stays off with a plain reason while the store's
 * admission check fails. The store must already be connected (connectEvaluationWorkspace).
 */
@Component({
  selector: 'obs-run-checks-dialog',
  standalone: true,
  imports: [RouterLink, AuraInputDirective, ButtonComponent, DialogComponent, FieldComponent, SkeletonComponent, StatusMessageComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-dialog
      [open]="open"
      title="Run checks now"
      description="Runs one check suite now. Results show on Quality when it finishes, usually within 5 minutes."
      [dismissible]="!busy()"
      (closed)="close()"
    >
      @if (listsLoading()) {
        <div class="loading" role="status" aria-label="Loading check suites">
          <aura-skeleton variant="line" [count]="3" />
        </div>
      } @else if (!suites().length) {
        <p class="empty">
          No check suites yet. Set one up in
          <a routerLink="/more/experiments/suites" (click)="close()">More › Experiments and baselines</a>.
        </p>
      } @else {
        <form class="form" id="run-checks-form" (submit)="start($event)" [attr.aria-busy]="busy()">
          <aura-field label="Check suite" for="run-checks-suite" [help]="suiteHelp()" [error]="fieldReason('suite')">
            <select auraInput id="run-checks-suite" [disabled]="busy()" (change)="onSuite($event)">
              @for (suite of suites(); track suite.suiteId + suite.suiteVersion) {
                <option [value]="key(suite)" [selected]="key(suite) === selectedSuiteKey()">{{ suiteName(suite.suiteId) }} · version {{ suite.suiteVersion }}</option>
              }
            </select>
          </aura-field>
          @if (fieldReason('questions'); as reason) {
            <div class="reason-row">
              <p class="reason" role="status">{{ reason }}</p>
              @if (canRetryQuestions()) {
                <button auraButton type="button" size="sm" variant="ghost" (click)="retryQuestions()">Try again</button>
              }
            </div>
          }

          <aura-field label="Judge" for="run-checks-judge" [error]="fieldReason('judge')">
            <select auraInput id="run-checks-judge" [disabled]="busy() || !judges().length" (change)="onJudge($event)">
              @if (!selectedJudgeKey()) { <option value="">Pick a judge</option> }
              @for (judge of judges(); track judge.evaluatorId + judge.evaluatorVersion) {
                <option [value]="judgeId(judge)" [selected]="judgeId(judge) === selectedJudgeKey()">{{ label(judge) }}{{ member(judge) ? '' : ' (not in this suite)' }}</option>
              }
            </select>
          </aura-field>

          <details class="advanced" [open]="advancedOpen()" (toggle)="onToggle($event)">
            <summary>Advanced runner details</summary>
            <p class="note">{{ runnerNote() }}</p>
            @if (fieldReason('runner'); as reason) {
              <p class="reason runner" role="status">{{ reason }}</p>
            }
            <div class="grid">
              @for (field of runnerFieldList; track field.key) {
                <aura-field [label]="field.label" [for]="'run-checks-' + field.key" [help]="field.help ?? null" [error]="runnerError(field.key)">
                  <input
                    auraInput
                    [id]="'run-checks-' + field.key"
                    [type]="field.key === 'seed' ? 'number' : 'text'"
                    autocomplete="off"
                    spellcheck="false"
                    [disabled]="busy()"
                    [value]="runner()[field.key]"
                    (input)="onRunner(field.key, $event)"
                  />
                </aura-field>
              }
            </div>
          </details>

          @if (failed()) {
            <aura-status-message tone="danger" title="Couldn't start the checks" live="assertive">
              Aura's check service didn't answer. Your choices are kept.
              @if (notice(); as text) { <span class="detail">{{ text }}</span> }
            </aura-status-message>
          }
        </form>
      }

      <div dialogActions class="actions">
        @if (summary(); as text) {
          <p class="summary" id="run-checks-reason">{{ text }}</p>
        }
        <button auraButton type="button" variant="secondary" [disabled]="busy()" (click)="close()">Cancel</button>
        <button
          auraButton
          type="submit"
          form="run-checks-form"
          variant="primary"
          [busy]="busy()"
          [disabled]="!canStart()"
          [attr.aria-describedby]="summary() ? 'run-checks-reason' : null"
        >
          {{ busy() ? 'Starting…' : 'Start checks' }}
        </button>
      </div>
    </aura-dialog>
  `,
  styles: [`
    .form { display: flex; flex-direction: column; gap: var(--space-4); }
    .loading { display: flex; flex-direction: column; gap: var(--space-2); }
    .empty { margin: 0; color: var(--text-muted); }
    .empty a { color: var(--accent-text); }
    .reason-row { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); margin-top: calc(var(--space-2) * -1); }
    .detail { display: block; margin-top: var(--space-1); }
    .reason { margin: 0; color: var(--warning-text); font: var(--text-meta); }
    .advanced { border: 1px solid var(--border); border-radius: var(--r-md); padding: var(--space-3) var(--space-4); }
    .advanced summary { cursor: pointer; font: var(--text-label); min-height: 24px; display: flex; align-items: center; }
    .reason.runner { margin: 0 0 var(--space-3); }
    .note { color: var(--text-muted); font: var(--text-meta); margin: var(--space-2) 0 var(--space-3); }
    .grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--space-3); }
    .actions { align-items: center; }
    .summary { flex: 1 1 100%; margin: 0; color: var(--warning-text); font: var(--text-meta); text-align: right; }
    @media (max-width: 760px) { .grid { grid-template-columns: minmax(0, 1fr); } .summary { text-align: left; } }
  `],
})
export class ObsRunChecksDialogComponent {
  /** Decorator inputs backed by signals (the vitest JIT renderer only binds decorator inputs). */
  @Input() set open(value: boolean) { this.openState.set(!!value); }
  get open(): boolean { return this.openState(); }
  /** Preselect this check suite when the dialog opens (otherwise the store's selection, then the first). */
  @Input() suiteId: string | null = null;
  @Output() readonly closed = new EventEmitter<void>();

  private readonly store = inject(EvaluationWorkspaceStore);
  private readonly toast = inject(AuraToastService);
  private readonly router = inject(Router);

  readonly openState = signal(false);
  readonly runnerFieldList = RUNNER_FIELDS;
  readonly busy = signal(false);
  readonly failed = signal(false);
  readonly loadingQuestions = signal(false);
  readonly questionsFailed = signal(false);
  readonly runner = signal<RunnerFields>(EMPTY_RUNNER);
  readonly prefill = signal<'job' | 'selection' | 'none'>('none');
  readonly advancedOpen = signal(false);
  private initialized = false;
  /** Datasets whose questions were already requested while this dialog is open (no retry loops). */
  private readonly requestedDatasets = new Set<string>();

  readonly notice = computed(() => this.store.notice());
  readonly suites = computed(() => this.store.data().suites?.items ?? []);
  readonly listsLoading = computed(() => this.store.state() === 'loading' && !this.store.data().suites);
  readonly selectedSuite = computed(() => this.store.selectedSuite());
  readonly selectedSuiteKey = computed(() => {
    const suite = this.selectedSuite();
    return suite ? suiteKey(suite) : '';
  });
  readonly judges = computed(() => orderJudges(this.selectedSuite(), this.store.data().evaluators?.items ?? []));
  readonly selectedJudgeKey = computed(() => {
    const judge = this.store.selectedEvaluator();
    return judge ? judgeKey(judge) : '';
  });
  readonly selectedSuiteName = computed(() => {
    const suite = this.selectedSuite();
    return suite ? this.suiteName(suite.suiteId) : undefined;
  });
  private readonly suiteDataset = computed(() => {
    const suite = this.selectedSuite();
    if (!suite) return null;
    return this.store.data().datasets?.items.find((item) => item.datasetId === suite.dataset.resourceId && item.datasetVersion === suite.dataset.resourceVersion) ?? null;
  });

  readonly suiteHelp = computed(() => {
    const suite = this.selectedSuite();
    if (!suite) return null;
    if (this.loadingQuestions()) return 'Loading questions…';
    const dataset = this.suiteDataset();
    const count = dataset ? ` (${dataset.caseCount.toLocaleString('en-GB')} questions)` : '';
    return `Uses test question set ${shortId(suite.dataset.resourceId)} ${suite.dataset.resourceVersion}${count}.`;
  });

  readonly reason = computed(() => {
    if (this.loadingQuestions()) return null;
    const reason = admissionReasonPlain(this.store.jobAdmissionReason(), this.selectedSuiteName());
    // The dialog has no question-set picker: the set comes from the suite, so say what went wrong.
    if (reason?.field === 'questions' && reason.message.startsWith('Pick a test question set')) {
      return {
        field: 'questions' as const,
        message: this.suiteDataset()
          ? "The questions of this suite couldn't be loaded."
          : "This suite's test question set isn't in the loaded list. Check it in More › Experiments and baselines.",
      };
    }
    return reason;
  });
  readonly canRetryQuestions = computed(() => this.reason()?.field === 'questions' && !!this.suiteDataset() && !this.busy());
  readonly summary = computed(() => {
    if (this.loadingQuestions()) return 'Loading questions…';
    return admissionSummary(this.reason());
  });
  readonly canStart = computed(() => !this.busy() && !this.loadingQuestions() && !this.reason() && this.suites().length > 0);
  readonly runnerNote = computed(() => {
    switch (this.prefill()) {
      case 'job': return 'Filled in from the last check of this suite. Change them only to repeat an older run exactly.';
      case 'selection': return 'Filled in from the run you chose. Change them only if you want a different run.';
      default: return 'Fill these in from the Aura version you want to check.';
    }
  });

  constructor() {
    // Pick the suite once the dialog is open and the suites are there (a deep link may open it before the store loads).
    effect(() => {
      const open = this.openState();
      const suites = this.suites();
      untracked(() => {
        if (!open) { this.initialized = false; this.requestedDatasets.clear(); return; }
        if (this.initialized || !suites.length) return;
        this.initialized = true;
        this.failed.set(false);
        this.questionsFailed.set(false);
        const current = this.selectedSuite();
        const keep = current && suites.some((suite) => suiteKey(suite) === suiteKey(current)) ? current : null;
        const wanted = (this.suiteId && suites.find((suite) => suite.suiteId === this.suiteId)) || keep || suites[0];
        if (keep && wanted === keep && this.store.jobBindings()) this.adoptSelection(keep);
        else this.chooseSuite(wanted);
      });
    });
    // Load the suite's questions, but never while the store is loading: the store's requests share one controller.
    effect(() => {
      const open = this.openState();
      const dataset = this.suiteDataset();
      const selected = this.store.selectedDataset();
      const storeLoading = this.store.state() === 'loading';
      untracked(() => {
        if (!open || !dataset || storeLoading || this.loadingQuestions()) return;
        if (selected?.datasetId === dataset.datasetId && selected.datasetVersion === dataset.datasetVersion) return;
        const key = `${dataset.datasetId}@${dataset.datasetVersion}`;
        if (this.requestedDatasets.has(key)) return;
        this.requestedDatasets.add(key);
        void this.loadQuestions(dataset);
      });
    });
  }

  key(suite: EvaluationSuite): string { return suiteKey(suite); }
  judgeId(judge: Parameters<typeof judgeKey>[0]): string { return judgeKey(judge); }
  label(judge: Parameters<typeof judgeLabel>[0]): string { return judgeLabel(judge); }
  member(judge: Parameters<typeof judgeLabel>[0]): boolean { return isSuiteMember(this.selectedSuite(), judge); }
  suiteName(suiteId: string): string { return suiteLabel(suiteId, this.suites()); }

  fieldReason(field: 'suite' | 'judge' | 'questions' | 'runner'): string | null {
    const reason = this.reason();
    return reason?.field === field ? reason.message : null;
  }

  runnerError(field: RunnerField): string | null {
    const errors = runnerErrors(this.runner());
    const error = errors[field];
    if (!error) return null;
    // Empty fields only complain once the runner details are what blocks Start.
    if (error === 'Fill this in.' && this.reason()?.field !== 'runner') return null;
    return error;
  }

  onSuite(event: Event): void {
    const value = (event.target as HTMLSelectElement).value;
    const suite = this.suites().find((item) => suiteKey(item) === value);
    if (suite) this.chooseSuite(suite);
  }

  onJudge(event: Event): void {
    const value = (event.target as HTMLSelectElement).value;
    const judge = this.store.data().evaluators?.items.find((item) => judgeKey(item) === value);
    if (judge) this.store.selectEvaluator(judge);
  }

  onRunner(field: RunnerField, event: Event): void {
    const value = (event.target as HTMLInputElement).value;
    this.runner.update((current) => ({ ...current, [field]: value }));
    this.bind();
  }

  onToggle(event: Event): void { this.advancedOpen.set((event.target as HTMLDetailsElement).open); }

  /** Selects a suite and one of its judges and prefills the runner details from its newest job. */
  chooseSuite(suite: EvaluationSuite): void {
    this.store.selectSuite(suite);
    this.questionsFailed.set(false);
    const judges = this.store.data().evaluators?.items ?? [];
    const current = this.store.selectedEvaluator();
    if (!current || !isSuiteMember(suite, current)) {
      const first = judges.find((judge) => isSuiteMember(suite, judge));
      if (first) this.store.selectEvaluator(first);
    }
    const job = newestJobForSuite(suite.suiteId, this.store.data().jobs?.items);
    if (job) {
      this.runner.set(runnerFromJob(job));
      this.prefill.set('job');
    } else {
      this.prefill.set('none');
      this.advancedOpen.set(true);
    }
    this.bind();
  }

  retryQuestions(): void {
    const dataset = this.suiteDataset();
    if (dataset) void this.loadQuestions(dataset);
  }

  async start(event?: Event): Promise<void> {
    event?.preventDefault();
    if (!this.canStart()) return;
    const name = this.selectedSuiteName() ?? 'the check suite';
    this.busy.set(true);
    this.failed.set(false);
    try {
      const ok = await this.store.submitJob();
      if (ok) {
        this.toast.show({
          message: `Checks started on ${name}.`,
          tone: 'success',
          actionLabel: 'See progress',
          action: () => { void this.router.navigateByUrl('/more/experiments/jobs'); },
        });
        this.busy.set(false);
        this.closed.emit();
        return;
      }
      this.failed.set(true);
    } catch {
      this.failed.set(true);
    } finally {
      this.busy.set(false);
    }
  }

  close(): void {
    if (this.busy()) return;
    this.closed.emit();
  }

  /** Opened from a setup page ("Run again"): keep its suite, judge and bound runner details. */
  private adoptSelection(suite: EvaluationSuite): void {
    const bindings = this.store.jobBindings();
    if (!bindings) { this.chooseSuite(suite); return; }
    this.runner.set(runnerFromBindings(bindings));
    this.prefill.set('selection');
  }

  private async loadQuestions(dataset: EvaluationDataset): Promise<void> {
    this.loadingQuestions.set(true);
    this.questionsFailed.set(false);
    try {
      const ok = await this.store.inspectDataset(dataset);
      this.questionsFailed.set(!ok);
    } catch {
      this.questionsFailed.set(true);
    } finally {
      this.loadingQuestions.set(false);
    }
  }

  private bind(): void {
    this.store.setJobAdmissionBindings(runnerBindings(this.runner(), this.selectedSuite()?.limits));
  }
}
