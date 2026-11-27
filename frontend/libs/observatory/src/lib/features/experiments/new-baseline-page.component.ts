import { ChangeDetectionStrategy, Component, Input, computed, inject, signal, type WritableSignal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import type { EvaluationExperiment } from '@aura/observatory-api-client';
import {
  AuraInputDirective,
  AuraToastService,
  ButtonComponent,
  EmptyStateComponent,
  FieldComponent,
  StatusMessageComponent,
} from '@aura/shared/ui';
import { experimentTitle, metricLabel, runLabel, suiteLabel } from './experiment-labels';
import { connectExperimentStore } from './experiment-page-data';
import {
  buildCandidateRequest,
  candidateEvaluator,
  evaluatorsForExperiment,
  findExperiment,
  metricForEvaluator,
  resultsForExperiment,
  splitVersionKey,
  versionKey,
  type CandidateDraft,
} from './experiment-requests';
import { ExperimentWorkspaceStore } from './experiment-workspace.store';
import { eventValue } from './experiments-page-helpers';
import { candidateDraftProblems } from './experiments-page-helpers';
import { ObsExperimentsLayoutComponent } from './experiments-layout.component';
import { experimentPageView, ObsExperimentsStatusComponent } from './experiments-status.component';

/** New baseline candidate (OBS-Q-22, boards W2ObsQExpBaselineNew, W2ObsQStatesExp4). */
@Component({
  selector: 'obs-new-baseline-page',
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
  ],
  providers: [ExperimentWorkspaceStore],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <obs-experiments-layout
      section="baselines"
      heading="New baseline candidate"
      description="Choose an experiment version and the check runs that prove it is good."
    >
      <obs-experiments-status [store]="store" what="experiments" [showActionErrors]="false" />

      @if (view() === 'ready') {
        @if (!experiments().length) {
          <aura-empty-state
            icon="list-checks"
            title="Create an experiment first"
            message="A baseline candidate is picked from an experiment version. You have no experiments yet."
          >
            <a auraButton variant="primary" routerLink="/more/experiments/new">New experiment</a>
          </aura-empty-state>
        } @else {
          <form class="form" (submit)="create($event)" novalidate>
            <section class="step" aria-labelledby="cand-step-1">
              <h2 id="cand-step-1">Pick the version that should become the baseline</h2>
              <aura-field label="Experiment" for="cand-experiment" [error]="fieldError('experiment')">
                <select auraInput id="cand-experiment" (change)="selectExperiment(value($event))">
                  <option value="" [selected]="!experimentKey()">Pick an experiment</option>
                  @for (item of experiments(); track item.experimentId + item.experimentVersion) {
                    <option [value]="key(item.experimentId, item.experimentVersion)" [selected]="experimentKey() === key(item.experimentId, item.experimentVersion)">
                      {{ experimentTitle(item) }} · {{ item.experimentVersion }}
                    </option>
                  }
                </select>
              </aura-field>

              @if (experimentPicked(); as exp) {
                <aura-field label="Version" for="cand-variant" [error]="fieldError('variant')">
                  <select auraInput id="cand-variant" (change)="selectVariant(value($event))">
                    <option value="" [selected]="!variantId()">Pick a version</option>
                    @for (variant of exp.variants; track variant.variantId) {
                      <option [value]="variant.variantId" [selected]="variantId() === variant.variantId">{{ variant.variantId }} · {{ variant.model.modelId }}</option>
                    }
                  </select>
                </aura-field>

                <fieldset class="checklist">
                  <legend>Question groups</legend>
                  @for (cohort of exp.cohorts; track cohort.cohortId) {
                    <label class="check">
                      <input type="checkbox" [checked]="cohortIds().includes(cohort.cohortId)" (change)="toggle(cohortIds, cohort.cohortId)" />
                      <span>{{ cohort.cohortId }} · {{ cohort.caseIds.length }} {{ cohort.caseIds.length === 1 ? 'question' : 'questions' }}</span>
                    </label>
                  }
                  @if (fieldError('cohorts'); as message) { <p class="error">{{ message }}</p> }
                </fieldset>

                <fieldset class="checklist">
                  <legend>Check runs to use</legend>
                  <div class="scroll">
                    @if (!variantId()) {
                      <p class="muted">Pick a version to see its finished check runs.</p>
                    } @else {
                      @for (result of runs(); track result.resultId) {
                        <label class="check">
                          <input type="checkbox" [checked]="resultIds().includes(result.resultId)" (change)="toggle(resultIds, result.resultId)" />
                          <span>{{ runLabel(result) }}</span>
                        </label>
                      } @empty {
                        <p class="muted">No finished check runs of this version yet.</p>
                      }
                    }
                  </div>
                  @if (fieldError('runs'); as message) { <p class="error">{{ message }}</p> }
                </fieldset>
              }
            </section>

            @if (experimentPicked(); as exp) {
              <section class="step" aria-labelledby="cand-step-2">
                <h2 id="cand-step-2">Pass mark</h2>
                <aura-field label="Judge" for="cand-judge" [error]="fieldError('judge')">
                  <select auraInput id="cand-judge" (change)="evaluatorKey.set(value($event))">
                    <option value="" [selected]="!evaluatorKey()">Pick a judge</option>
                    @for (judge of judges(); track judge.evaluatorId + judge.evaluatorVersion) {
                      <option [value]="key(judge.evaluatorId, judge.evaluatorVersion)" [selected]="evaluatorKey() === key(judge.evaluatorId, judge.evaluatorVersion)">
                        {{ metricLabel(metricOf(judge)) || 'Judge' }} · {{ judge.evaluatorVersion }} · {{ judge.kind.replace('_', '-') }}
                      </option>
                    }
                  </select>
                </aura-field>
                <div class="readonly">
                  <span class="label" id="cand-measure-label">What is measured</span>
                  <span aria-labelledby="cand-measure-label">{{ metric() ? metricLabel(metric()) : 'Pick a judge first' }}</span>
                  <span class="muted">Read from the judge.</span>
                </div>
                <aura-field label="Pass mark" for="cand-threshold" help="Between 0 and 1." [error]="fieldError('threshold')">
                  <input auraInput id="cand-threshold" type="number" inputmode="decimal" min="0" max="1" step="0.01" [value]="thresholdValue()" (input)="thresholdValue.set(value($event))" />
                </aura-field>
                <p class="muted">The date range and repeat settings are read from the check runs you pick.</p>
                <details class="advanced">
                  <summary>Advanced</summary>
                  <p class="exact">{{ suiteLabel(exp.suite) }} · suite <code>{{ exp.suite.resourceId }}</code> {{ exp.suite.resourceVersion }}</p>
                  @if (judge(); as j) {
                    <p class="exact">Measure key: <code>{{ metric() || 'unknown' }}</code>. Judge ID: <code>{{ j.evaluatorId }}</code> · version {{ j.evaluatorVersion }} · {{ j.kind }}.</p>
                    <p class="exact">Pass mark rule: mean score, higher is better, relative to the baseline, at least 1 question; missing results count as not sure.</p>
                  }
                  @if (resultIds().length) {
                    <p class="exact">Check runs: {{ resultIds().join(', ') }}</p>
                    @if (firstRunRepeat(); as repeat) { <p class="exact">Repeat settings (from the first run): {{ repeat }}</p> }
                  }
                </details>
              </section>
            }

            @if (submitError(); as message) {
              <aura-status-message tone="danger" title="We couldn't create the candidate" live="assertive">{{ message }}</aura-status-message>
            } @else if (submitted() && problems().length) {
              <aura-status-message tone="danger" title="Check the form" live="assertive">
                {{ problems().length === 1 ? problems()[0].title + '.' : 'Fix the ' + problems().length + ' marked items, then try again.' }}
              </aura-status-message>
            }

            <div class="actions">
              <button auraButton type="submit" variant="primary" [busy]="busy()" [disabled]="busy()">{{ busy() ? 'Creating…' : 'Create candidate' }}</button>
              <a auraButton variant="ghost" routerLink="/more/experiments/baselines">Cancel</a>
            </div>
          </form>
        }
      }
    </obs-experiments-layout>
  `,
  styles: [`
    :host { display: block; }
    .muted { color: var(--text-muted); margin: 0; }
    .form { display: flex; flex-direction: column; gap: var(--space-6); max-width: 44rem; }
    .step { display: flex; flex-direction: column; gap: var(--space-4); }
    h2 { font: var(--text-section); margin: 0; }
    .checklist { border: 1px solid var(--border); border-radius: var(--r-md); margin: 0; min-width: 0; padding: var(--space-3) var(--space-4); }
    legend { font: var(--text-label); padding: 0 var(--space-1); }
    .scroll { display: flex; flex-direction: column; max-height: 16rem; overflow: auto; }
    .check { align-items: center; display: flex; gap: var(--space-3); min-height: 36px; }
    .check input { block-size: 18px; flex: none; inline-size: 18px; margin: 0; }
    .error { color: var(--danger-text); font: var(--text-meta); margin: var(--space-2) 0 0; }
    .readonly { display: flex; flex-direction: column; gap: 2px; }
    .readonly .label { font: var(--text-label); }
    .advanced summary { cursor: pointer; font: var(--text-label); min-height: 32px; padding: var(--space-1) 0; }
    .exact { font: var(--text-meta); margin: var(--space-2) 0 0; overflow-wrap: anywhere; }
    code { font-family: var(--font-mono); font-size: .8125rem; }
    .actions { display: flex; flex-wrap: wrap; gap: var(--space-3); }
    @media (pointer: coarse) { .check { min-height: 44px; } }
  `],
})
export class ObsNewBaselinePageComponent {
  readonly value = eventValue;
  readonly store = inject(ExperimentWorkspaceStore);
  private readonly router = inject(Router);
  private readonly toast = inject(AuraToastService);

  /** `?experiment=<id>@<version>` preselects the experiment (link from Experiments). */
  @Input() set experiment(value: string | null | undefined) {
    if (value) this.selectExperiment(value);
  }

  readonly experimentKey = signal('');
  readonly variantId = signal('');
  readonly cohortIds = signal<readonly string[]>([]);
  readonly resultIds = signal<readonly string[]>([]);
  readonly evaluatorKey = signal('');
  readonly thresholdValue = signal('');
  readonly submitted = signal(false);
  readonly submitError = signal<string | null>(null);

  readonly view = computed(() => experimentPageView(this.store));
  readonly experiments = computed(() => this.store.data().experiments?.items ?? []);
  readonly experimentPicked = computed((): EvaluationExperiment | null => {
    const [id, version] = splitVersionKey(this.experimentKey());
    return findExperiment(this.store.data(), id, version);
  });
  readonly runs = computed(() => {
    const exp = this.experimentPicked();
    return exp && this.variantId() ? resultsForExperiment(this.store.data(), exp, this.variantId()) : [];
  });
  readonly judges = computed(() => {
    const exp = this.experimentPicked();
    return exp ? evaluatorsForExperiment(this.store.data(), exp) : [];
  });
  readonly judge = computed(() => candidateEvaluator(this.store.data(), { experiment: this.experimentPicked(), evaluatorKey: this.evaluatorKey() }));
  readonly metric = computed(() => metricForEvaluator(this.store.data(), this.judge()));
  readonly draft = computed((): CandidateDraft => ({
    experiment: this.experimentPicked(),
    variantId: this.variantId(),
    cohortIds: this.cohortIds(),
    resultIds: this.resultIds(),
    evaluatorKey: this.evaluatorKey(),
    metric: this.metric(),
    thresholdValue: this.thresholdValue(),
  }));
  readonly problems = computed(() => candidateDraftProblems(this.store.data(), this.draft()));
  readonly busy = computed(() => this.store.busyAction() === 'create-baseline');
  /** Reproducibility copied into the candidate from the first picked run (old "candidate binding" summary). */
  readonly firstRunRepeat = computed(() => {
    const first = this.store.data().results?.items.find((item) => item.resultId === this.resultIds()[0]);
    if (!first) return null;
    const r = first.provenance.reproducibility;
    return `run ${first.createdAt} · seed ${r.seed} · ${r.clockMode} clock · fixture ${r.fixtureRevision} / prompt ${r.promptRevision} / policy ${r.policyRevision}`;
  });

  readonly key = versionKey;
  readonly experimentTitle = experimentTitle;
  readonly metricLabel = metricLabel;
  readonly runLabel = runLabel;
  readonly suiteLabel = suiteLabel;

  constructor() {
    connectExperimentStore(this.store);
  }

  metricOf(judge: { evaluatorId: string; evaluatorVersion: string; kind: string }): string {
    return metricForEvaluator(this.store.data(), judge as never);
  }

  fieldError(field: string): string | null {
    if (!this.submitted()) return null;
    const problem = this.problems().find((item) => item.field === field);
    return problem ? `${problem.title}. ${problem.message}` : null;
  }

  selectExperiment(key: string): void {
    this.experimentKey.set(key);
    this.variantId.set('');
    this.cohortIds.set([]);
    this.resultIds.set([]);
    this.evaluatorKey.set('');
    this.submitError.set(null);
  }

  selectVariant(value: string): void {
    this.variantId.set(value);
    this.resultIds.set([]);
  }

  toggle(list: WritableSignal<readonly string[]>, id: string): void {
    list.update((items) => (items.includes(id) ? items.filter((item) => item !== id) : [...items, id]));
  }

  async create(event: Event): Promise<void> {
    event.preventDefault();
    if (this.busy()) return;
    this.submitted.set(true);
    this.submitError.set(null);
    if (this.problems().length) return;
    const request = buildCandidateRequest(this.store.data(), this.draft());
    if (!request) {
      this.submitError.set("Some picks aren't valid any more. Check the version and check runs, then try again.");
      return;
    }
    await this.store.createBaselineCandidate(request);
    if (this.store.error()) {
      this.submitError.set('Nothing was saved. Your choices are kept, so you can try again.');
      return;
    }
    this.toast.show({
      message: 'Baseline candidate created.',
      tone: 'success',
      actionLabel: 'See baselines',
      action: () => void this.router.navigateByUrl('/more/experiments/baselines'),
    });
    void this.router.navigateByUrl('/more/experiments/baselines');
  }
}
