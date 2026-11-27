import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { AuraToastService, IconButtonComponent, SkeletonComponent } from '@aura/shared/ui';
import { formatDurationMs } from '../../observatory-models';
import { ObsRunContext } from './run-context';
import { ObsRunContinuationComponent } from './run-continuation.component';
import { recordedLabel } from './run-details.utils';
import { ObsRunLogsComponent } from './run-logs.component';
import { partOfAuraLabel } from './run-page.utils';
import { ObsRunPhasesComponent } from './run-phases.component';
import { allManifests } from './run-records';
import { ObsRunSpanTreeComponent } from './run-span-tree.component';
import { manifestCountLabel, reasonWord, runStatusWord } from './run-wording';

type IdRow = { readonly label: string; readonly value: string };

/**
 * Run page › Details (OBS-P-18..21): key facts, logs, and Advanced with ids, completeness,
 * recorded phases, background work after the answer and the raw step tree.
 */
@Component({
  selector: 'obs-run-details-tab',
  standalone: true,
  imports: [IconButtonComponent, SkeletonComponent, ObsRunLogsComponent, ObsRunPhasesComponent, ObsRunContinuationComponent, ObsRunSpanTreeComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h2 class="sr-only">Details</h2>
    @if (ctx.detail(); as run) {
      <dl class="fields">
        <div><dt>Status</dt><dd>{{ statusWord() }}</dd></div>
        <div><dt>Started</dt><dd><time [attr.datetime]="run.startedAt">{{ started() }}</time></dd></div>
        <div><dt>Took</dt><dd>{{ took() }}</dd></div>
        <div><dt>Part of Aura</dt><dd>{{ partOfAura() }}</dd></div>
        <div><dt>Model</dt><dd>{{ run.model ?? 'Not recorded' }}</dd></div>
        <div><dt>Deployment</dt><dd>{{ run.deploymentId }}</dd></div>
        <div><dt>Recorded</dt><dd>{{ recorded() }}</dd></div>
      </dl>

      <obs-run-logs />

      <details class="advanced">
        <summary>
          <span class="advanced-title">Advanced</span>
          <span class="hint">Technical names and raw records</span>
        </summary>
        <dl class="ids">
          <div><dt>Error kind</dt><dd class="mono">{{ ctx.failure()?.errorClass ?? 'None recorded' }}</dd></div>
          <div><dt>Run status</dt><dd class="mono">{{ run.status }}</dd></div>
          @for (row of idRows(); track row.label) {
            <div>
              <dt>{{ row.label }}</dt>
              <dd class="id-row">
                <span class="mono truncate" [attr.title]="row.value">{{ row.value }}</span>
                <button auraIconButton size="sm" icon="copy" type="button" [attr.aria-label]="'Copy ' + row.label" [attr.title]="'Copy ' + row.label" (click)="copy(row)"></button>
              </dd>
            </div>
          }
          <div><dt>Evidence manifests</dt><dd>{{ manifests() }}</dd></div>
          <div>
            <dt>Completeness</dt>
            <dd>
              @if (ctx.inspection(); as inspection) {
                <span class="mono">{{ inspection.completeness.state }}</span>
                @for (reason of completenessReasons(); track reason) {
                  <span class="reason"> · <span class="mono">{{ reason }}</span>: {{ reasonWord(reason) }}</span>
                }
              } @else {
                Not available
              }
            </dd>
          </div>
        </dl>
        <obs-run-phases [run]="ctx.run()" [resetKey]="ctx.runId()" />
        <obs-run-continuation [detail]="run" />
        <obs-run-span-tree [trace]="ctx.trace()" [runStartedAt]="run.startedAt" [resetKey]="ctx.runId()" (retry)="ctx.retry()" />
      </details>
    } @else {
      <dl class="fields" role="status" aria-busy="true">
        <span class="sr-only">Loading the details</span>
        @for (label of skeletonLabels; track label) {
          <div><dt>{{ label }}</dt><dd><aura-skeleton variant="line" width="8rem" /></dd></div>
        }
      </dl>
    }
  `,
  styles: [`
    :host { display: grid; gap: var(--space-6); padding-top: var(--space-6); }
    dl { margin: 0; }
    .fields { display: grid; gap: var(--space-3) var(--space-6); grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr)); }
    .fields div, .ids div { min-width: 0; }
    dt { color: var(--text-muted); font: var(--text-meta); }
    dd { font: var(--text-label); margin: var(--space-1) 0 0; overflow-wrap: anywhere; }
    .advanced { border: 1px solid var(--border); border-radius: var(--r-md); padding: var(--space-3) var(--space-4); }
    .advanced > summary { align-items: center; border-radius: var(--r-sm); cursor: pointer; display: flex; flex-wrap: wrap; gap: var(--space-2); min-height: 40px; }
    .advanced-title { font: var(--text-label); }
    .hint { color: var(--text-muted); font: var(--text-meta); }
    .ids { display: grid; gap: var(--space-3); grid-template-columns: repeat(auto-fit, minmax(16rem, 1fr)); margin: var(--space-3) 0 var(--space-4); }
    .ids dd { font: var(--text-meta); }
    .mono { font-family: var(--font-mono); font-size: 13px; }
    .id-row { align-items: center; display: flex; gap: var(--space-2); min-width: 0; }
    .truncate { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .reason { color: var(--text-muted); }
    @media (max-width: 760px) {
      .advanced { padding: var(--space-3); }
      .advanced > summary { min-height: 44px; }
    }
  `],
})
export class ObsRunDetailsTabComponent {
  protected readonly ctx = inject(ObsRunContext);
  private readonly toast = inject(AuraToastService);

  protected readonly skeletonLabels = ['Status', 'Started', 'Took', 'Part of Aura', 'Model'];
  protected readonly reasonWord = reasonWord;
  protected readonly statusWord = computed(() => runStatusWord(this.ctx.detail()?.status ?? 'unknown'));
  protected readonly started = computed(() => {
    const iso = this.ctx.detail()?.startedAt;
    const at = iso ? new Date(iso) : null;
    return at && !Number.isNaN(at.getTime()) ? at.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'medium' }) : 'Unknown';
  });
  protected readonly took = computed(() => formatDurationMs(this.ctx.detail()?.durationMs ?? null));
  protected readonly partOfAura = computed(() => partOfAuraLabel(this.ctx.detail()?.componentIds ?? []));
  protected readonly recorded = computed(() => recordedLabel(this.ctx.run()));
  protected readonly manifests = computed(() => manifestCountLabel(allManifests(this.ctx.inspection())));
  protected readonly completenessReasons = computed(() => [...new Set(this.ctx.inspection()?.completeness.reasons ?? [])]);
  protected readonly idRows = computed<ReadonlyArray<IdRow>>(() => {
    const run = this.ctx.detail();
    if (!run) return [];
    const rows: IdRow[] = [{ label: 'Run ID', value: run.runId }];
    const traceId = run.traceId ?? this.ctx.trace()?.traceId ?? null;
    if (traceId) rows.push({ label: 'Trace ID', value: traceId });
    rows.push({ label: 'Deployment ID', value: run.deploymentId });
    return rows;
  });

  protected async copy(row: IdRow): Promise<void> {
    try {
      await navigator.clipboard.writeText(row.value);
      this.toast.show({ message: `${row.label} copied`, tone: 'success' });
    } catch {
      this.toast.show({ message: `Couldn't copy the ${row.label}. Select it and copy it yourself.`, tone: 'danger' });
    }
  }
}
