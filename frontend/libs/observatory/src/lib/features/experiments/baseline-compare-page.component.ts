import { ChangeDetectionStrategy, Component, Input, computed, effect, inject, signal, untracked, type WritableSignal } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  AuraInputDirective,
  ButtonComponent,
  EmptyStateComponent,
  FieldComponent,
  PillComponent,
  StatusMessageComponent,
} from '@aura/shared/ui';
import { baselineName, decisionLabel, decisionTone, regressionHeadline, regressionTitle, runLabel } from './experiment-labels';
import { comparisonMeta } from './experiments-page-helpers';
import { connectExperimentStore } from './experiment-page-data';
import {
  buildComparisonRequest,
  canCompare,
  comparableVariants,
  experimentForBaseline,
  promotedBaselines,
  resultsForExperiment,
  splitVersionKey,
  versionKey,
} from './experiment-requests';
import { ExperimentWorkspaceStore } from './experiment-workspace.store';
import { eventValue } from './experiments-page-helpers';
import { ObsExperimentsLayoutComponent } from './experiments-layout.component';
import { experimentPageView, ObsExperimentsStatusComponent } from './experiments-status.component';
import { ObsRegressionMeasuresComponent } from './regression-measures.component';


/** Compare with baseline (OBS-Q-26, boards W2ObsQExpCompare, W2ObsQStatesExp5). */
@Component({
  selector: 'obs-baseline-compare-page',
  standalone: true,
  imports: [
    RouterLink,
    AuraInputDirective,
    ButtonComponent,
    EmptyStateComponent,
    FieldComponent,
    PillComponent,
    StatusMessageComponent,
    ObsExperimentsLayoutComponent,
    ObsExperimentsStatusComponent,
    ObsRegressionMeasuresComponent,
  ],
  providers: [ExperimentWorkspaceStore],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <obs-experiments-layout
      section="compare"
      heading="Compare with baseline"
      description="Check whether a new version is as good as the baseline on the same questions."
    >
      <obs-experiments-status [store]="store" what="baselines" [showActionErrors]="false" />

      @if (view() === 'ready') {
        @if (!baselines().length) {
          <aura-empty-state
            icon="shield-check"
            title="No baseline to compare with yet"
            message="Make a baseline first: create a candidate from an experiment, then make it the baseline."
          >
            <a auraButton variant="primary" routerLink="/more/experiments/baselines">Go to Baselines</a>
          </aura-empty-state>
        } @else {
          <form class="form" (submit)="compare($event)" novalidate>
            <aura-field label="Baseline" for="compare-baseline">
              <select auraInput id="compare-baseline" (change)="selectBaseline(value($event))">
                <option value="" [selected]="!baselineKey()">Pick a baseline in use</option>
                @for (item of baselines(); track item.baselineId + item.baselineVersion) {
                  <option [value]="key(item.baselineId, item.baselineVersion)" [selected]="baselineKey() === key(item.baselineId, item.baselineVersion)">
                    {{ baselineName(item) }} · in use
                  </option>
                }
              </select>
            </aura-field>

            @if (selectedBaseline(); as chosen) {
              @if (experiment(); as exp) {
                <aura-field label="Version to test" for="compare-variant" help="Any other version of the same experiment.">
                  <select auraInput id="compare-variant" (change)="selectVariant(value($event))">
                    <option value="" [selected]="!variantId()">Pick a version</option>
                    @for (variant of variants(); track variant.variantId) {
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
                </fieldset>

                <fieldset class="checklist scroll">
                  <legend>Check runs of this version</legend>
                  @if (!variantId()) {
                    <p class="muted">Pick a version to see its check runs.</p>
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
                </fieldset>
              } @else {
                <aura-status-message tone="warning" title="This baseline's experiment isn't loaded">
                  Its experiment {{ chosen.experiment.resourceVersion }} isn't in the list right now. Try again in a moment.
                </aura-status-message>
              }
            }

            @if (formError(); as message) {
              <aura-status-message tone="danger" title="These runs can't be compared" live="assertive">{{ message }}</aura-status-message>
            }

            <div class="actions">
              <button auraButton type="submit" variant="primary" [busy]="busy()" [disabled]="busy()">
                {{ busy() ? 'Comparing…' : 'Compare' }}
              </button>
            </div>
          </form>
        }

        @if (result(); as r) {
          <section class="result" aria-labelledby="compare-result-title">
            <div class="result-head">
              <div>
                <h2 id="compare-result-title" tabindex="-1">{{ regressionHeadline(r) }}</h2>
                <p class="muted">{{ comparisonMeta(r) }}</p>
              </div>
              <aura-pill [tone]="decisionTone(r.decision)">{{ decisionLabel(r.decision) }}</aura-pill>
            </div>
            <obs-regression-measures [regression]="r" [data]="store.data()" [caption]="regressionTitle(r)" />
            <div>
              <a auraButton variant="secondary" iconEnd="chevron-right" [routerLink]="['/more/experiments/regressions', r.regressionId]">Find the likely cause</a>
            </div>
          </section>
        }
      }
    </obs-experiments-layout>
  `,
  styles: [`
    :host { display: block; }
    .muted { color: var(--text-muted); margin: 0; }
    .form { display: flex; flex-direction: column; gap: var(--space-4); max-width: 40rem; }
    .checklist { border: 1px solid var(--border); border-radius: var(--r-md); display: flex; flex-direction: column; gap: var(--space-1); margin: 0; min-width: 0; padding: var(--space-3) var(--space-4); }
    .checklist.scroll { max-height: 16rem; overflow: auto; }
    legend { font: var(--text-label); padding: 0 var(--space-1); }
    .check { align-items: center; display: flex; gap: var(--space-3); min-height: 36px; }
    .check input { block-size: 18px; flex: none; inline-size: 18px; margin: 0; }
    .actions { display: flex; gap: var(--space-3); }
    .result { border-top: 1px solid var(--border); display: flex; flex-direction: column; gap: var(--space-4); padding-top: var(--space-6); }
    .result-head { align-items: flex-start; display: flex; flex-wrap: wrap; gap: var(--space-3); justify-content: space-between; }
    .result-head h2 { font: var(--text-section); margin: 0 0 var(--space-1); }
    @media (pointer: coarse) { .check { min-height: 44px; } }
  `],
})
export class ObsBaselineComparePageComponent {
  readonly value = eventValue;
  readonly store = inject(ExperimentWorkspaceStore);

  /** `?baseline=<id>@<version>` preselects a baseline (link from Baselines). */
  @Input() set baseline(value: string | null | undefined) {
    if (value) this.selectBaseline(value);
  }

  readonly baselineKey = signal('');
  readonly variantId = signal('');
  readonly cohortIds = signal<readonly string[]>([]);
  readonly resultIds = signal<readonly string[]>([]);
  readonly formError = signal<string | null>(null);

  readonly view = computed(() => experimentPageView(this.store));
  readonly baselines = computed(() => promotedBaselines(this.store.data()));
  readonly selectedBaseline = computed(() => {
    const [id, version] = splitVersionKey(this.baselineKey());
    return this.baselines().find((item) => item.baselineId === id && item.baselineVersion === version) ?? null;
  });
  readonly experiment = computed(() => {
    const chosen = this.selectedBaseline();
    return chosen ? experimentForBaseline(this.store.data(), chosen) : null;
  });
  readonly variants = computed(() => {
    const exp = this.experiment();
    return exp ? comparableVariants(exp, this.selectedBaseline()) : [];
  });
  readonly runs = computed(() => {
    const exp = this.experiment();
    return exp && this.variantId() ? resultsForExperiment(this.store.data(), exp, this.variantId()) : [];
  });
  readonly busy = computed(() => this.store.busyAction() === 'compare');
  /** The comparison just made on this page. */
  readonly result = computed(() => this.store.selectedRegression());

  readonly key = versionKey;
  readonly baselineName = baselineName;
  readonly runLabel = runLabel;
  readonly regressionHeadline = regressionHeadline;
  readonly regressionTitle = regressionTitle;
  readonly comparisonMeta = comparisonMeta;
  readonly decisionLabel = decisionLabel;
  readonly decisionTone = decisionTone;

  /** Prefill the question groups with the baseline's own, as before, once its data is loaded. */
  private prefillPending = false;

  constructor() {
    connectExperimentStore(this.store);
    effect(() => {
      const chosen = this.selectedBaseline();
      untracked(() => {
        if (!chosen || !this.prefillPending) return;
        this.prefillPending = false;
        this.cohortIds.set([...chosen.cohortIds]);
      });
    });
  }

  selectBaseline(key: string): void {
    this.baselineKey.set(key);
    this.variantId.set('');
    this.resultIds.set([]);
    this.cohortIds.set([]);
    this.formError.set(null);
    this.prefillPending = Boolean(key);
    const chosen = this.selectedBaseline();
    if (chosen) {
      this.prefillPending = false;
      this.cohortIds.set([...chosen.cohortIds]);
    }
  }

  selectVariant(value: string): void {
    this.variantId.set(value);
    this.resultIds.set([]);
    this.formError.set(null);
  }

  toggle(list: WritableSignal<readonly string[]>, id: string): void {
    list.update((items) => (items.includes(id) ? items.filter((item) => item !== id) : [...items, id]));
    this.formError.set(null);
  }

  /** Plain reason why the form can't be sent yet (null when it can). */
  validation(): string | null {
    if (!this.selectedBaseline()) return 'Pick a baseline in use.';
    if (!this.experiment()) return "This baseline's experiment isn't loaded. Try again in a moment.";
    if (!this.variantId()) return 'Pick the version to test.';
    if (!this.cohortIds().length) return 'Pick at least one question group.';
    if (!this.resultIds().length) return 'Pick at least one check run of this version.';
    return null;
  }

  async compare(event: Event): Promise<void> {
    event.preventDefault();
    if (this.busy()) return;
    const problem = this.validation();
    const draft = { baseline: this.selectedBaseline(), variantId: this.variantId(), cohortIds: this.cohortIds(), resultIds: this.resultIds() };
    if (problem || !canCompare(this.store.data(), draft)) {
      this.formError.set(problem ?? 'Pick runs of a different version than the baseline.');
      return;
    }
    const request = buildComparisonRequest(this.store.data(), draft);
    if (!request) return;
    this.formError.set(null);
    await this.store.compare(request);
    if (this.store.error()) {
      this.formError.set("Aura couldn't compare these runs. Nothing was saved. Try again, or pick runs that used the same judge.");
      return;
    }
    queueMicrotask(() => document.getElementById('compare-result-title')?.focus());
  }
}
