import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { Router } from '@angular/router';
import {
  AuraInputDirective,
  ButtonComponent,
  CardComponent,
  FieldComponent,
  PageComponent,
  PageHeaderComponent,
  StatusMessageComponent,
} from '@aura/shared/ui';
import { connectEvaluationWorkspace } from '../evaluation/evaluation-workspace.store';
import { EVAL_SETUP_STYLES } from './eval-setup-styles';
import { ObsEvalBackLinkComponent, ObsEvalScopeStateComponent } from './eval-setup-ui.components';
import { datasetLabel, judgeKindLabel, judgeLabel, measureLabel, newUuid, scopeStatus } from './eval-setup-wording';
import {
  buildSuiteRequest,
  defaultSuiteDraft,
  definitionKey,
  findEvaluator,
  invalidGroups,
  missingSummary,
  validateSuiteDraft,
  type SuiteDraft,
  type SuiteField,
} from './new-suite.utils';
import { lastCreatedSuite, SUITES_ROUTE } from './suites.utils';

interface FieldSpec { readonly field: SuiteField; readonly label: string; readonly help?: string; readonly numeric?: boolean }

const LIMIT_FIELDS: ReadonlyArray<FieldSpec> = [
  { field: 'caseBudget', label: 'Questions per run', numeric: true },
  { field: 'maxCases', label: 'Most questions allowed', numeric: true },
  { field: 'timeoutMinutes', label: 'Time limit (minutes)', numeric: true },
  { field: 'maxConcurrency', label: 'Checks at the same time', numeric: true },
  { field: 'maxAttempts', label: 'Tries per question', numeric: true },
  { field: 'maxInputKb', label: 'Largest question (KB)', numeric: true },
  { field: 'maxOutputKb', label: 'Largest answer (KB)', numeric: true },
  { field: 'maxTokens', label: 'Longest answer (tokens)', numeric: true },
];
const COMPONENT_FIELDS: ReadonlyArray<FieldSpec> = [
  { field: 'componentId', label: 'Part of Aura (component ID)' },
  { field: 'componentVersion', label: 'Component version' },
  { field: 'codeRevision', label: 'Code revision' },
  { field: 'imageDigest', label: 'Image digest', help: '64 characters, from the deployment.' },
  { field: 'configurationRevision', label: 'Configuration revision' },
  { field: 'createdByComponent', label: 'Created by (component)' },
  { field: 'createdByVersion', label: 'Created by (version)' },
  { field: 'sourceDigest', label: 'Source digest' },
];

/** OBS-Q-09 New check suite form (W2ObsQExpSuiteNew, W2ObsQStatesExp2). */
@Component({
  selector: 'obs-new-suite-page',
  standalone: true,
  imports: [
    PageComponent, PageHeaderComponent, ButtonComponent, CardComponent, FieldComponent, AuraInputDirective, StatusMessageComponent,
    ObsEvalBackLinkComponent, ObsEvalScopeStateComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-page width="narrow">
      <obs-eval-back-link [to]="suitesRoute" label="Back to Check suites" />
      <aura-page-header title="New check suite" description="Pick questions and a judge. Defaults cover the rest." />

      <obs-eval-scope-state [status]="status()" loadingLabel="Loading question sets and judges" skeleton="card" [count]="2"
        errorTitle="Couldn't load question sets and judges" (retry)="store.load()">
        @if (draft(); as d) {
        <form class="form" novalidate (submit)="submit($event)" aria-label="New check suite">
          @if (showSummary() && summary(); as problems) {
            <aura-status-message tone="danger" [title]="problems.title" live="assertive">{{ problems.message }}</aura-status-message>
          } @else if (!summary()) {
            <aura-status-message tone="success" title="Ready to create">
              A question set and a judge are picked. Limits and the Advanced details use defaults.
            </aura-status-message>
          }
          @if (saveFailed()) {
            <aura-status-message tone="danger" title="Couldn't create the suite" live="assertive">
              The check service didn't answer. Your answers are kept; try again in a moment.
            </aura-status-message>
          }

          <aura-card>
            <fieldset class="group">
              <legend>1. What to check</legend>
              <aura-field label="Test question set" for='suite-dataset' help="Only ready sets can be used." [error]="shown('datasetKey')">
                <select auraInput id='suite-dataset' (change)="set('datasetKey', $event)">
                  <option value="">Pick a set</option>
                  @for (dataset of activeDatasets(); track dataset.datasetId + dataset.datasetVersion) {
                    <option [value]="key(dataset.datasetId, dataset.datasetVersion)" [selected]="key(dataset.datasetId, dataset.datasetVersion) === d.datasetKey">
                      {{ datasetName(dataset) }} · version {{ dataset.datasetVersion }} · {{ dataset.caseCount }} questions
                    </option>
                  }
                </select>
              </aura-field>
              <aura-field label="Judge" for='suite-judge' help="New suites start with a rule-based judge. Add AI judges after they are qualified."
                [error]="shown('evaluatorKey')">
                <select auraInput id='suite-judge' (change)="set('evaluatorKey', $event)">
                  <option value="">Pick a judge</option>
                  @for (evaluator of ruleBasedJudges(); track evaluator.evaluatorId + evaluator.evaluatorVersion) {
                    <option [value]="key(evaluator.evaluatorId, evaluator.evaluatorVersion)" [selected]="key(evaluator.evaluatorId, evaluator.evaluatorVersion) === d.evaluatorKey">
                      {{ judgeName(evaluator) }} · version {{ evaluator.evaluatorVersion }} · {{ kindName(evaluator.kind) }}
                    </option>
                  }
                </select>
              </aura-field>
              <aura-field label="Version" for="suite-version" help="Saved suites never change. A new version keeps the old one." [error]="shown('version')">
                <input auraInput id="suite-version" autocomplete="off" [value]="d.version" (input)="set('version', $event)" />
              </aura-field>
            </fieldset>
          </aura-card>

          <aura-card>
            <fieldset class="group">
              <legend>2. Pass mark</legend>
              <aura-field label="What is measured" for="suite-measure" help="Comes from the judge. The exact key is under Advanced.">
                <input auraInput id="suite-measure" readonly [value]="measure()" />
              </aura-field>
              <aura-field label="Pass mark" for='suite-pass-mark' help="Between 0 and 1. 0.85 means 85% of answers must pass." [error]="shown('passMark')">
                <input auraInput id='suite-pass-mark' inputmode="decimal" [value]="d.passMark" (input)="set('passMark', $event)" />
              </aura-field>
              <p class="note">Rule: the average over all questions must be at least the pass mark. Questions with no result count as "not sure".</p>
            </fieldset>
          </aura-card>

          <details class="disclosure" [open]="limitsOpen()" (toggle)="limitsOpen.set(isOpen($event))">
            <summary>Limits · defaults are fine for most suites</summary>
            <div class="grid">
              @for (spec of limitFields; track spec.field) {
                <aura-field [label]="spec.label" [for]="'suite-' + spec.field" [error]="shown(spec.field)">
                  <input auraInput [id]="'suite-' + spec.field" inputmode="numeric" [value]="d[spec.field]" (input)="set(spec.field, $event)" />
                </aura-field>
              }
            </div>
          </details>

          <details class="disclosure" [open]="advancedOpen()" (toggle)="advancedOpen.set(isOpen($event))">
            <summary>Advanced: which part of Aura, and where it came from</summary>
            <p class="note">Filled in from the newest saved suite. Change only if you test a different build.</p>
            <div class="grid">
              @for (spec of componentFields; track spec.field) {
                <aura-field [label]="spec.label" [for]="'suite-' + spec.field" [help]="spec.help ?? null" [error]="shown(spec.field)">
                  <input auraInput [id]="'suite-' + spec.field" autocomplete="off" spellcheck="false" [value]="d[spec.field]" (input)="set(spec.field, $event)" />
                </aura-field>
              }
              <aura-field label="Measure key" for="suite-measure-key" help="Read from the judge.">
                <input auraInput id="suite-measure-key" readonly [value]="measureKey()" />
              </aura-field>
            </div>
            <p class="note">Stored as metadata only and kept until you delete it. Raw test content is never sent.</p>
          </details>

          <div class="actions">
            <button auraButton type="button" (click)="checkMissing()">Check what is missing</button>
            <button auraButton type="submit" variant="primary" [busy]="saving()">{{ saving() ? 'Creating…' : 'Create suite' }}</button>
          </div>
        </form>
        }
      </obs-eval-scope-state>
    </aura-page>
  `,
  styles: [EVAL_SETUP_STYLES, `
    .form { display: grid; gap: var(--space-4); min-width: 0; }
    .group { border: 0; display: grid; gap: var(--space-4); margin: 0; min-width: 0; padding: 0; }
    legend { font: var(--text-card-title); margin-bottom: var(--space-4); padding: 0; }
    .disclosure { background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-lg); padding: var(--space-4) var(--space-6); }
    .disclosure > summary { cursor: pointer; font: var(--text-label); min-height: 24px; }
    .disclosure[open] > summary { margin-bottom: var(--space-4); }
    .grid { display: grid; gap: var(--space-4); grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr)); }
    .actions { display: flex; flex-wrap: wrap; gap: var(--space-3); justify-content: flex-end; }
    @media (max-width: 760px) { .disclosure { padding: var(--space-4); } .actions { justify-content: stretch; } .actions > * { flex: 1 1 auto; } }
  `],
})
export class ObsNewSuitePageComponent {
  readonly store = connectEvaluationWorkspace();
  private readonly router = inject(Router);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly suitesRoute = SUITES_ROUTE;
  readonly limitFields = LIMIT_FIELDS;
  readonly componentFields = COMPONENT_FIELDS;
  readonly draft = signal<SuiteDraft | null>(null);
  readonly touched = signal(false);
  readonly showSummary = signal(false);
  readonly saveFailed = signal(false);
  readonly limitsOpen = signal(false);
  readonly advancedOpen = signal(false);
  private readonly suiteId = newUuid('00000000-0000-4000-8000-000000000106');

  private readonly datasets = computed(() => this.store.data().datasets?.items ?? []);
  private readonly evaluators = computed(() => this.store.data().evaluators?.items ?? []);
  readonly activeDatasets = computed(() => this.datasets().filter((item) => item.state === 'active'));
  readonly ruleBasedJudges = computed(() => this.evaluators().filter((item) => item.kind === 'deterministic'));
  readonly status = computed(() => {
    const data = this.store.data();
    const datasets = scopeStatus(this.store.state(), data.datasets);
    return datasets.view === 'ready' ? scopeStatus(this.store.state(), data.evaluators) : datasets;
  });
  readonly errors = computed(() => {
    const draft = this.draft();
    return draft ? validateSuiteDraft(draft, this.datasets(), this.evaluators()) : {};
  });
  readonly summary = computed(() => missingSummary(this.errors()));
  readonly saving = computed(() => this.store.busyAction() === 'create-suite');
  private readonly judge = computed(() => {
    const draft = this.draft();
    return draft ? findEvaluator(draft.evaluatorKey, this.evaluators()) : undefined;
  });
  readonly measure = computed(() => (this.judge() ? measureLabel(this.judge()?.metric) : 'Pick a judge first'));
  readonly measureKey = computed(() => this.judge()?.metric ?? '');

  constructor() {
    // Fill the defaults once the lists are there; keep what the owner typed afterwards.
    effect(() => {
      if (this.status().view !== 'ready' || untracked(() => this.draft())) return;
      const data = this.store.data();
      untracked(() => this.draft.set(defaultSuiteDraft(
        data.datasets?.items ?? [], data.evaluators?.items ?? [], data.suites?.items ?? [], this.store.selectedEvaluator(),
      )));
    });
  }

  key(id: string, version: string): string { return definitionKey(id, version); }
  datasetName(dataset: Parameters<typeof datasetLabel>[0]): string { return datasetLabel(dataset); }
  judgeName(evaluator: Parameters<typeof judgeLabel>[0]): string { return judgeLabel(evaluator); }
  kindName(kind: string): string { return judgeKindLabel(kind).toLowerCase(); }
  isOpen(event: Event): boolean { return (event.target as HTMLDetailsElement).open; }

  /** Field errors show after "Check what is missing" or a submit attempt. */
  shown(field: SuiteField): string | null { return this.touched() ? this.errors()[field] ?? null : null; }

  set(field: SuiteField, event: Event): void {
    const value = (event.target as HTMLInputElement | HTMLSelectElement).value;
    this.draft.update((draft) => (draft ? { ...draft, [field]: value } : draft));
    this.saveFailed.set(false);
  }

  checkMissing(): boolean {
    this.touched.set(true);
    this.showSummary.set(true);
    const errors = this.errors();
    const groups = invalidGroups(errors);
    if (!groups.length) return true;
    if (groups.some((group) => group.id === 'limits')) this.limitsOpen.set(true);
    if (groups.some((group) => group.id === 'component' || group.id === 'provenance')) this.advancedOpen.set(true);
    const first = groups[0].fields.find((field) => errors[field]);
    const ids: Partial<Record<SuiteField, string>> = { datasetKey: 'suite-dataset', evaluatorKey: 'suite-judge', passMark: 'suite-pass-mark' };
    const id = first ? ids[first] ?? `suite-${first}` : '';
    setTimeout(() => this.host.nativeElement.querySelector<HTMLElement>(`#${id}`)?.focus());
    return false;
  }

  async submit(event: Event): Promise<void> {
    event.preventDefault();
    const draft = this.draft();
    if (!draft || this.saving() || !this.checkMissing()) return;
    const request = buildSuiteRequest(draft, this.datasets(), this.evaluators(), this.suiteId);
    if (!request) return;
    this.saveFailed.set(false);
    const created = await this.store.createSuite(request);
    if (!created) { this.saveFailed.set(true); return; }
    lastCreatedSuite.set(request);
    void this.router.navigate([SUITES_ROUTE], { queryParams: { created: request.suiteId } });
  }
}
