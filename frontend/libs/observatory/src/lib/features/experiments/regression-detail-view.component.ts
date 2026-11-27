import { ChangeDetectionStrategy, Component, Input, OnChanges, SimpleChanges, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { EvaluationAttribution, EvaluationRegression } from '@aura/observatory-api-client';
import { ButtonComponent, ErrorStateComponent, PillComponent, SkeletonComponent } from '@aura/shared/ui';
import { formatClockTime } from '../../ui/obs-format';
import {
  attributionLabel,
  cohortImpactLabel,
  decisionLabel,
  decisionTone,
  evidenceLabel,
  evidenceTone,
  joinAnd,
  regressionTitle,
  shortId,
} from './experiment-labels';
import type { ExperimentWorkspaceStore } from './experiment-workspace.store';
import { ObsRegressionMeasuresComponent } from './regression-measures.component';

/** "Using tools: try-qwen3 got worse" style heading for the detail. */
export function regressionDetailHeading(regression: Pick<EvaluationRegression, 'variant' | 'decision'>): string {
  const name = regression.variant.variantId;
  switch (regression.decision) {
    case 'regressed': return `${name} got worse`;
    case 'unchanged': return `${name}: no change`;
    case 'inconclusive': return `${name}: not sure`;
    case 'unavailable': return `${name}: no result yet`;
    case 'incompatible': return `${name}: can't compare`;
  }
}

/** "Compared today 09:40 with baseline 1.0.0 · 2 runs each · groups tools-core and tools-calendar" */
export function regressionDetailMeta(regression: EvaluationRegression, now = Date.now()): string {
  const base = regression.baselineResultIds.length;
  const cand = regression.candidateResultIds.length;
  const runs = base === cand ? `${base} ${base === 1 ? 'run' : 'runs'} each` : `${base} baseline ${base === 1 ? 'run' : 'runs'} vs ${cand}`;
  const groups = regression.cohortIds.length ? ` · groups ${joinAnd(regression.cohortIds)}` : '';
  return `Compared ${formatClockTime(regression.createdAt, now)} with baseline ${regression.baseline.resourceVersion} · ${runs}${groups}`;
}

/** Why no cause can be named, in plain words (null when there are candidates to show). */
export function attributionGap(attribution: Pick<EvaluationAttribution, 'availability' | 'candidates'> | null): { title: string; message: string } | null {
  if (!attribution) return null;
  if (attribution.availability === 'incompatible') {
    return { title: 'Not enough evidence to name a cause', message: 'These versions are too different to name one cause.' };
  }
  if (attribution.availability !== 'available' || !attribution.candidates.length) {
    return { title: 'Not enough evidence to name a cause', message: 'Only one thing changed in too few questions. Run more checks on both versions, then try again.' };
  }
  return null;
}

type AttributionLoad = 'loading' | 'ready' | 'error';

/**
 * One comparison with its baseline (OBS-Q-27, W2ObsQExpRegression): decision, measures, exact
 * versions, and the likely cause ranked. The exact-version attribution is loaded on open; the
 * attribution embedded in the regression is shown until it arrives.
 */
@Component({
  selector: 'obs-regression-detail-view',
  standalone: true,
  imports: [RouterLink, ButtonComponent, ErrorStateComponent, PillComponent, SkeletonComponent, ObsRegressionMeasuresComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <article class="detail" [attr.aria-labelledby]="headingId">
      <div class="head">
        <h2 [id]="headingId" tabindex="-1">{{ heading() }}</h2>
        <p class="muted">{{ meta() }}</p>
        <div class="pills">
          <aura-pill [tone]="decisionTone(regression.decision)">{{ decisionLabel(regression.decision) }}</aura-pill>
          <aura-pill [tone]="evidenceTone(regression.evidenceState)" [dot]="false">{{ evidenceLabel(regression.evidenceState) }}</aura-pill>
        </div>
      </div>

      <obs-regression-measures [regression]="regression" [data]="store.data()" [caption]="regressionTitle(regression)" />

      <p class="muted">
        Shown in plain words on
        <a [routerLink]="['/quality/regressions', regression.regressionId]">Quality › Got worse</a>.
      </p>

      <section class="cause" [attr.aria-labelledby]="headingId + '-cause'" [attr.aria-busy]="load() === 'loading' && !attribution() ? 'true' : null">
        <h3 [id]="headingId + '-cause'">Likely cause</h3>
        <p class="muted">Ranked by how well it explains the change</p>

        @if (load() === 'error' && !attribution()) {
          <aura-error-state compact [headingLevel]="3" title="Couldn't load the likely cause" message="The comparison above is still correct." (retry)="loadAttribution()" />
        } @else if (!attribution()) {
          <span class="sr-only">Loading the likely cause</span>
          <aura-skeleton variant="row" [count]="2" />
        } @else if (gap(); as g) {
          <div class="gap">
            <strong>{{ g.title }}</strong>
            <p class="muted">{{ g.message }}</p>
            <button auraButton type="button" size="sm" variant="secondary" icon="refresh" (click)="loadAttribution()">Try again</button>
          </div>
        } @else {
          <ol class="candidates">
            @for (candidate of candidates(); track candidate.rank + candidate.bindingKind) {
              <li>
                <span class="rank" aria-hidden="true">{{ candidate.rank }}</span>
                <div>
                  <span class="sr-only">Rank {{ candidate.rank }}: </span>
                  <strong>{{ attributionLabel(candidate) }}</strong>
                  <p class="muted">{{ cohortImpactLabel(candidate.affectedCohortIds, candidate.unaffectedCohortIds) }}</p>
                </div>
              </li>
            }
          </ol>
          <details class="evidence">
            <summary>Evidence</summary>
            <ul>
              @for (candidate of candidates(); track candidate.rank + candidate.bindingKind) {
                <li>
                  <span>Rank {{ candidate.rank }} · {{ candidate.bindingKind }}{{ candidate.componentId ? ' ' + candidate.componentId : '' }} · {{ candidate.beforeRevision }} → {{ candidate.afterRevision }}</span>
                  <ul>
                    @for (reference of candidate.evidence; track reference.kind + reference.id) {
                      <li>{{ reference.kind.replace('_', ' ') }} <code [attr.title]="reference.id">{{ shortId(reference.id) }}</code> · {{ reference.version }}</li>
                    } @empty {
                      <li>Not enough evidence</li>
                    }
                  </ul>
                </li>
              }
            </ul>
            <p class="muted">Availability: <code>{{ attribution()?.availability }}</code></p>
          </details>
        }
      </section>
    </article>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .detail { display: flex; flex-direction: column; gap: var(--space-4); }
    h2 { font: var(--text-section); margin: 0 0 var(--space-1); overflow-wrap: anywhere; }
    h3 { font: var(--text-card-title); margin: 0; }
    .muted { color: var(--text-muted); margin: 0; }
    .pills { display: flex; flex-wrap: wrap; gap: var(--space-2); margin-top: var(--space-2); }
    a { color: var(--accent-text); }
    .cause { border-top: 1px solid var(--border); display: flex; flex-direction: column; gap: var(--space-3); padding-top: var(--space-4); }
    .candidates { display: flex; flex-direction: column; gap: var(--space-3); list-style: none; margin: 0; padding: 0; }
    .candidates > li { align-items: flex-start; display: flex; gap: var(--space-3); }
    .rank {
      align-items: center; background: var(--accent-subtle); border-radius: 999px; color: var(--accent-text); display: inline-flex;
      flex: none; font: var(--text-label); height: 28px; justify-content: center; width: 28px;
    }
    .gap { background: var(--surface-subtle); border-radius: var(--r-md); display: flex; flex-direction: column; align-items: flex-start; gap: var(--space-2); padding: var(--space-4); }
    .evidence summary { cursor: pointer; font: var(--text-label); min-height: 32px; padding: var(--space-1) 0; }
    .evidence ul { display: flex; flex-direction: column; gap: var(--space-1); font: var(--text-meta); margin: var(--space-2) 0; padding-left: var(--space-4); }
    code { font-family: var(--font-mono); font-size: .8125rem; }
    @media (forced-colors: active) { .rank { border: 1px solid CanvasText; } }
  `],
})
export class ObsRegressionDetailViewComponent implements OnChanges {
  @Input({ required: true }) store!: ExperimentWorkspaceStore;
  @Input({ required: true }) regression!: EvaluationRegression;
  @Input() headingId = 'regression-detail-title';

  readonly load = signal<AttributionLoad>('loading');

  readonly decisionLabel = decisionLabel;
  readonly decisionTone = decisionTone;
  readonly evidenceLabel = evidenceLabel;
  readonly evidenceTone = evidenceTone;
  readonly attributionLabel = attributionLabel;
  readonly cohortImpactLabel = cohortImpactLabel;
  readonly regressionTitle = regressionTitle;
  readonly shortId = shortId;

  ngOnChanges(changes: SimpleChanges): void {
    const previous = changes['regression']?.previousValue as EvaluationRegression | undefined;
    if (changes['regression'] && (previous?.regressionId !== this.regression.regressionId || previous?.regressionVersion !== this.regression.regressionVersion)) {
      void this.loadAttribution();
    }
  }

  heading(): string { return regressionDetailHeading(this.regression); }
  meta(): string { return regressionDetailMeta(this.regression); }

  /** The exact-version attribution when loaded for this regression, otherwise the embedded one. */
  attribution(): EvaluationAttribution | null {
    const loaded = this.store.data().attribution;
    if (loaded && loaded.regression.resourceId === this.regression.regressionId && loaded.regression.resourceVersion === this.regression.regressionVersion) return loaded;
    return this.load() === 'loading' ? null : this.regression.attribution ?? null;
  }

  candidates() { return [...(this.attribution()?.candidates ?? [])].sort((a, b) => a.rank - b.rank); }
  gap() { return attributionGap(this.attribution()); }

  async loadAttribution(): Promise<void> {
    this.load.set('loading');
    this.store.openRegression(this.regression);
    await this.store.inspectAttribution(this.regression.regressionId, this.regression.regressionVersion);
    const loaded = this.store.data().attribution;
    this.load.set(loaded && loaded.regression.resourceId === this.regression.regressionId ? 'ready' : 'error');
  }
}
