import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import type { EvaluationSuite } from '@aura/observatory-api-client';
import {
  AuraInputDirective,
  AuraToastService,
  ButtonComponent,
  EmptyStateComponent,
  FieldComponent,
  StatusMessageComponent,
} from '@aura/shared/ui';
import { EXPERIMENT_VARIANT_MAX } from './experiment-contract-guards';
import { shortId } from './experiment-labels';
import { connectExperimentStore } from './experiment-page-data';
import {
  buildExperimentRequest,
  newUuid,
  resultExactBindings,
  resultsForSuite,
  splitVersionKey,
  versionKey,
  type ExperimentDraft,
  type VariantDraft,
} from './experiment-requests';
import { ExperimentWorkspaceStore } from './experiment-workspace.store';
import { eventValue } from './experiments-page-helpers';
import { ObsExperimentsLayoutComponent } from './experiments-layout.component';
import { experimentPageView, ObsExperimentsStatusComponent } from './experiments-status.component';
import { experimentDraftProblems, hasSomethingToCompare } from './new-experiment-form';
import { ObsNewExperimentVersionComponent } from './new-experiment-version.component';

const emptyVariant = (): VariantDraft => ({ variantId: '', sourceResultId: '' });

/** New experiment (OBS-Q-20) with versions and the inline remove confirm (OBS-Q-21). */
@Component({
  selector: 'obs-new-experiment-page',
  standalone: true,
  imports: [
    RouterLink,
    AuraInputDirective,
    ButtonComponent,
    EmptyStateComponent,
    FieldComponent,
    StatusMessageComponent,
    ObsExperimentsLayoutComponent,
    ObsExperimentsStatusComponent,
    ObsNewExperimentVersionComponent,
  ],
  providers: [ExperimentWorkspaceStore],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <obs-experiments-layout section="list" heading="New experiment" description="Pick the questions, then the versions of Aura to compare.">
      <obs-experiments-status [store]="store" what="check suites and runs" [showActionErrors]="false" />

      @if (view() === 'ready') {
        @if (!canStart()) {
          <aura-empty-state
            icon="list-checks"
            title="Nothing to compare yet"
            message="An experiment needs a check suite and at least 2 finished check runs of it. Run checks twice, with different settings."
          >
            <a auraButton variant="primary" routerLink="/more/experiments/jobs">Run checks</a>
            <a auraButton variant="secondary" routerLink="/more/experiments/suites">Check suites</a>
          </aura-empty-state>
        } @else {
          <form class="form" (submit)="create($event)" novalidate>
            <section class="step" aria-labelledby="exp-step-1">
              <h2 id="exp-step-1">1. What to test on</h2>
              <aura-field label="Check suite" for="exp-suite" [error]="fieldError('suite')">
                <select auraInput id="exp-suite" (change)="selectSuite(value($event))">
                  <option value="" [selected]="!suiteKey()">Pick a check suite</option>
                  @for (suite of suites(); track suite.suiteId + suite.suiteVersion) {
                    <option [value]="key(suite.suiteId, suite.suiteVersion)" [selected]="suiteKey() === key(suite.suiteId, suite.suiteVersion)">
                      Check suite {{ shortId(suite.suiteId) }} · version {{ suite.suiteVersion }} · {{ suite.state === 'active' ? 'ready' : suite.state }}
                    </option>
                  }
                </select>
              </aura-field>

              <aura-field label="Question group name" for="exp-cohort" help="A short name for the questions you pick below." [error]="fieldError('cohort')">
                <input auraInput id="exp-cohort" autocomplete="off" spellcheck="false" [value]="cohortId()" (input)="cohortId.set(value($event))" />
              </aura-field>

              <fieldset class="checklist" [attr.aria-describedby]="fieldError('cases') ? 'exp-cases-error' : null">
                <legend>Questions to include</legend>
                @if (!suite()) {
                  <p class="muted">Pick a check suite to see its questions.</p>
                } @else {
                  <div class="checklist-head">
                    <span class="muted" aria-live="polite">{{ caseIds().length }} of {{ cases().length }} selected</span>
                    <button auraButton type="button" size="sm" variant="ghost" [disabled]="!cases().length" (click)="toggleAllCases()">
                      {{ allCasesSelected() ? 'Clear all' : 'Select all' }}
                    </button>
                  </div>
                  <div class="scroll">
                    @for (item of cases(); track item.caseId + item.caseVersion; let index = $index) {
                      <label class="check">
                        <input type="checkbox" [checked]="caseIds().includes(item.caseId)" (change)="toggleCase(item.caseId)" />
                        <span>Question {{ index + 1 }} · <code [attr.title]="item.caseId + ' · version ' + item.caseVersion">{{ shortId(item.caseId) }}</code></span>
                      </label>
                    } @empty {
                      <p class="muted">This suite has no questions loaded yet.</p>
                    }
                  </div>
                }
                @if (fieldError('cases'); as message) { <p id="exp-cases-error" class="error">{{ message }}</p> }
              </fieldset>
            </section>

            <section class="step" aria-labelledby="exp-step-2">
              <h2 id="exp-step-2">2. Versions to compare <span class="muted">· {{ variants().length }} of {{ max }}, at least 2</span></h2>
              @if (!suite()) {
                <p class="muted">Pick a check suite first: each version is based on one of its finished check runs.</p>
              }
              @for (variant of variants(); track $index; let index = $index) {
                <obs-new-experiment-version
                  [index]="index"
                  [draft]="variant"
                  [results]="results()"
                  [canRemove]="variants().length > 2"
                  [confirming]="pendingRemoval() === index"
                  [error]="fieldError('version-' + index)"
                  (changed)="updateVariant($event.index, $event.patch)"
                  (removeRequested)="pendingRemoval.set($event)"
                  (removeConfirmed)="removeVariant($event)"
                  (removeCancelled)="pendingRemoval.set(null)"
                />
              }
              <div class="add">
                <button auraButton type="button" variant="secondary" icon="plus" [disabled]="variants().length >= max" (click)="addVariant()">Add version</button>
                <span class="muted" aria-live="polite">
                  {{ variants().length >= max ? max + ' of ' + max + ' versions, the most allowed.' : 'Each version must use a different check run.' }}
                </span>
              </div>
              @for (problem of versionProblems(); track problem.title) {
                <aura-status-message tone="danger" [title]="problem.title" live="off">{{ problem.message }}</aura-status-message>
              }
            </section>

            <details class="advanced">
              <summary>Advanced: experiment ID and version</summary>
              <div class="advanced-fields">
                <aura-field label="Experiment ID" for="exp-id" help="Made for you. Change only to re-create a known experiment." [error]="fieldError('advanced')">
                  <input auraInput id="exp-id" autocomplete="off" spellcheck="false" [value]="experimentId()" (input)="experimentId.set(value($event).trim())" />
                </aura-field>
                <aura-field label="Version" for="exp-version">
                  <input auraInput id="exp-version" autocomplete="off" [value]="experimentVersion()" (input)="experimentVersion.set(value($event).trim())" />
                </aura-field>
              </div>
              @if (suite(); as s) {
                <p class="exact">Suite <code>{{ s.suiteId }}</code> {{ s.suiteVersion }} · question set <code>{{ s.dataset.resourceId }}</code> {{ s.dataset.resourceVersion }} · {{ s.evaluators.length }} judge(s)</p>
              }
              @for (line of exactBindings(); track $index) {
                <p class="exact">Version {{ $index + 1 }}: {{ line }}</p>
              }
              <p class="muted">Stored as metadata only, for a controlled check; kept until you delete it.</p>
            </details>

            @if (submitError(); as message) {
              <aura-status-message tone="danger" title="We couldn't create the experiment" live="assertive">{{ message }}</aura-status-message>
            } @else if (submitted() && problems().length) {
              <aura-status-message tone="danger" title="Check the form" live="assertive">
                {{ problems().length === 1 ? problems()[0].title + '.' : 'Fix the ' + problems().length + ' marked items, then try again.' }}
              </aura-status-message>
            }

            <div class="actions">
              <button auraButton type="submit" variant="primary" [busy]="busy()" [disabled]="busy()">{{ busy() ? 'Creating…' : 'Create experiment' }}</button>
              <a auraButton variant="ghost" routerLink="/more/experiments/list">Cancel</a>
            </div>
          </form>
        }
      }
    </obs-experiments-layout>
  `,
  styles: [`
    :host { display: block; }
    .muted { color: var(--text-muted); margin: 0; }
    .form { display: flex; flex-direction: column; gap: var(--space-6); max-width: 48rem; }
    .step { display: flex; flex-direction: column; gap: var(--space-4); }
    h2 { font: var(--text-section); margin: 0; }
    h2 .muted { font: var(--text-body); }
    .checklist { border: 1px solid var(--border); border-radius: var(--r-md); margin: 0; min-width: 0; padding: var(--space-3) var(--space-4); }
    legend { font: var(--text-label); padding: 0 var(--space-1); }
    .checklist-head { align-items: center; display: flex; gap: var(--space-3); justify-content: space-between; margin-bottom: var(--space-2); }
    .scroll { display: flex; flex-direction: column; max-height: 16rem; overflow: auto; }
    .check { align-items: center; display: flex; gap: var(--space-3); min-height: 36px; }
    .check input { block-size: 18px; flex: none; inline-size: 18px; margin: 0; }
    .error { color: var(--danger-text); font: var(--text-meta); margin: var(--space-2) 0 0; }
    .add { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-3); }
    .advanced summary { cursor: pointer; font: var(--text-label); min-height: 32px; padding: var(--space-1) 0; }
    .advanced-fields { display: grid; gap: var(--space-3) var(--space-4); grid-template-columns: minmax(0, 2fr) minmax(0, 1fr); margin: var(--space-3) 0; }
    .exact { font: var(--text-meta); margin: 0 0 var(--space-2); overflow-wrap: anywhere; }
    code { font-family: var(--font-mono); font-size: .8125rem; }
    .actions { display: flex; flex-wrap: wrap; gap: var(--space-3); }
    @media (max-width: 760px) { .advanced-fields { grid-template-columns: minmax(0, 1fr); } }
    @media (pointer: coarse) { .check { min-height: 44px; } }
  `],
})
export class ObsNewExperimentPageComponent {
  readonly value = eventValue;
  readonly store = inject(ExperimentWorkspaceStore);
  private readonly router = inject(Router);
  private readonly toast = inject(AuraToastService);
  readonly max = EXPERIMENT_VARIANT_MAX;

  readonly suiteKey = signal('');
  readonly cohortId = signal('');
  readonly caseIds = signal<readonly string[]>([]);
  readonly variants = signal<readonly VariantDraft[]>([emptyVariant(), emptyVariant()]);
  readonly experimentId = signal(newUuid());
  readonly experimentVersion = signal('1.0.0');
  readonly pendingRemoval = signal<number | null>(null);
  readonly submitted = signal(false);
  readonly submitError = signal<string | null>(null);

  readonly view = computed(() => experimentPageView(this.store));
  readonly suites = computed(() => this.store.data().suites?.items ?? []);
  readonly canStart = computed(() => hasSomethingToCompare(this.store.data()));
  readonly suite = computed((): EvaluationSuite | null => {
    const [id, version] = splitVersionKey(this.suiteKey());
    return this.suites().find((item) => item.suiteId === id && item.suiteVersion === version) ?? null;
  });
  readonly cases = computed(() => (this.suite() ? this.store.data().cases?.items ?? [] : []));
  readonly allCasesSelected = computed(() => this.cases().length > 0 && this.cases().every((item) => this.caseIds().includes(item.caseId)));
  readonly results = computed(() => resultsForSuite(this.store.data(), this.suite()));
  readonly draft = computed((): ExperimentDraft => ({
    experimentId: this.experimentId(),
    experimentVersion: this.experimentVersion(),
    suite: this.suite(),
    cohortId: this.cohortId().trim(),
    caseIds: this.caseIds(),
    variants: this.variants(),
  }));
  readonly problems = computed(() => experimentDraftProblems(this.store.data(), this.draft()));
  readonly versionProblems = computed(() => (this.submitted() ? this.problems().filter((item) => item.field === 'versions') : []));
  readonly busy = computed(() => this.store.busyAction() === 'create-experiment');
  readonly exactBindings = computed(() =>
    this.variants().map((item) => {
      const result = this.results().find((entry) => entry.resultId === item.sourceResultId);
      return result ? `${item.variantId || 'not named yet'} · ${resultExactBindings(result)}` : `${item.variantId || 'not named yet'} · no check run picked`;
    }),
  );

  readonly key = versionKey;
  readonly shortId = shortId;

  constructor() {
    connectExperimentStore(this.store);
  }

  fieldError(field: string): string | null {
    if (!this.submitted()) return null;
    const problem = this.problems().find((item) => item.field === field);
    return problem ? `${problem.title}. ${problem.message}` : null;
  }

  selectSuite(key: string): void {
    this.suiteKey.set(key);
    this.caseIds.set([]);
    this.variants.update((items) => items.map((item) => ({ ...item, sourceResultId: '' })));
    const suite = this.suite();
    if (suite) void this.store.loadCases(suite);
  }

  toggleCase(caseId: string): void {
    this.caseIds.update((items) => (items.includes(caseId) ? items.filter((item) => item !== caseId) : [...items, caseId]));
  }

  toggleAllCases(): void {
    this.caseIds.set(this.allCasesSelected() ? [] : this.cases().map((item) => item.caseId));
  }

  addVariant(): void {
    if (this.variants().length < this.max) this.variants.update((items) => [...items, emptyVariant()]);
  }

  updateVariant(index: number, patch: Partial<VariantDraft>): void {
    this.variants.update((items) => items.map((item, current) => (current === index ? { ...item, ...patch } : item)));
    this.submitError.set(null);
  }

  removeVariant(index: number): void {
    if (this.variants().length <= 2) return;
    this.variants.update((items) => items.filter((_, current) => current !== index));
    this.pendingRemoval.set(null);
    this.toast.show({ message: `Version ${index + 1} removed.` });
  }

  async create(event: Event): Promise<void> {
    event.preventDefault();
    if (this.busy()) return;
    this.submitted.set(true);
    this.submitError.set(null);
    if (this.problems().length) return;
    const request = buildExperimentRequest(this.store.data(), this.draft());
    if (!request) {
      this.submitError.set("Some picks aren't valid any more. Check the suite and check runs, then try again.");
      return;
    }
    await this.store.createExperiment(request);
    if (this.store.error()) {
      this.submitError.set('Nothing was saved. Your choices are kept, so you can try again.');
      return;
    }
    this.toast.show({
      message: 'Experiment created.',
      tone: 'success',
      actionLabel: 'See experiments',
      action: () => void this.router.navigateByUrl('/more/experiments/list'),
    });
    void this.router.navigateByUrl('/more/experiments/list');
  }
}
