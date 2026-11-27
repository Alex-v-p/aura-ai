import { ChangeDetectionStrategy, Component, Input } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { Deployment, RunSummary } from '@aura/observatory-api-client';
import { ButtonComponent, IconComponent, PillComponent, TableBoxComponent, type AuraPillTone } from '@aura/shared/ui';
import { durationAriaLabel, formatDurationMs } from '../../observatory-models';
import { deploymentCellLabel } from './all-runs-filters';
import {
  RUN_STATUS_LABELS, hasMissingDetails, missingDetailsReason, partOfRun, runStatusTone, runTitle, runningForLabel, startedLabel,
} from './problems-view';

export interface AllRunsRow {
  readonly runId: string;
  readonly title: string;
  readonly part: string;
  readonly statusLabel: string;
  readonly tone: AuraPillTone;
  readonly started: string;
  readonly took: string;
  readonly tookLabel: string;
  readonly model: string;
  readonly deployment: string;
  readonly hasSteps: boolean;
  readonly missing: string | null;
}

/** Maps a run to its table row (plain words; ids only behind technical details). */
export function allRunsRow(run: RunSummary, deployments: ReadonlyArray<Deployment>, now: number = Date.now()): AllRunsRow {
  const part = partOfRun(run.componentIds);
  const running = run.durationMs === null && (run.status === 'running' || run.status === 'queued');
  return {
    runId: run.runId,
    title: runTitle(part, run.status),
    part: part.label,
    statusLabel: RUN_STATUS_LABELS[run.status],
    tone: runStatusTone(run.status),
    started: startedLabel(run.startedAt, now),
    took: running ? runningForLabel(run.startedAt, now) : formatDurationMs(run.durationMs),
    tookLabel: running ? runningForLabel(run.startedAt, now) : durationAriaLabel(run.durationMs),
    model: run.model ?? '–',
    deployment: deploymentCellLabel(run.deploymentId, deployments),
    hasSteps: run.traceId !== null,
    missing: hasMissingDetails(run) ? missingDetailsReason(run) : null,
  };
}

/** The All runs table (OBS-P-10): scrolls inside its box with a sticky header. */
@Component({
  selector: 'obs-all-runs-table',
  standalone: true,
  imports: [RouterLink, TableBoxComponent, PillComponent, ButtonComponent, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-table-box label="All runs. Scroll for more rows and columns." maxHeight="70vh">
      <table class="aura-table">
        <caption class="sr-only">All runs, newest first</caption>
        <thead>
          <tr>
            <th scope="col">Run</th>
            <th scope="col">Status</th>
            <th scope="col">Started</th>
            <th scope="col" class="r">Took</th>
            <th scope="col">Model</th>
            <th scope="col">Deployment</th>
            <th scope="col"><span class="sr-only">Open</span></th>
          </tr>
        </thead>
        <tbody>
          @for (row of rows; track row.runId) {
            <tr>
              <th scope="row" class="run">
                <a class="title" [routerLink]="['/problems', row.runId]" [attr.title]="row.title">{{ row.title }}</a>
                <span class="sub">{{ row.part }}</span>
                @if (technical) { <code class="id" [attr.title]="row.runId">{{ row.runId }}</code> }
                @if (row.missing) {
                  <span class="missing" [attr.title]="row.missing">
                    <aura-icon name="info" [size]="14" />Some details missing<span class="sr-only">: {{ row.missing }}</span>
                  </span>
                }
              </th>
              <td><aura-pill [tone]="row.tone">{{ row.statusLabel }}</aura-pill></td>
              <td class="nowrap">{{ row.started }}</td>
              <td class="r num nowrap" [attr.title]="row.tookLabel">{{ row.took }}</td>
              <td class="mono">{{ row.model }}</td>
              <td class="nowrap">{{ row.deployment }}</td>
              <td>
                @if (row.hasSteps) {
                  <a auraButton variant="ghost" size="sm" iconEnd="chevron-right" [routerLink]="['/problems', row.runId, 'steps']"
                    [attr.aria-label]="'Open steps for ' + row.title + ', ' + row.started">Steps</a>
                }
              </td>
            </tr>
          }
          @if (loading) {
            @for (n of [1, 2, 3]; track n) {
              <tr class="skeleton-row" aria-hidden="true">
                <td colspan="7"><span class="bar"></span></td>
              </tr>
            }
          }
        </tbody>
      </table>
    </aura-table-box>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    table { min-width: 860px; }
    .run { max-width: 22rem; }
    /* Row headers look like cells: the shared sticky header style is for the column heads. */
    tbody th.run { background: transparent; border-bottom: 1px solid var(--border); color: var(--text); font: inherit; padding: 12px 16px; position: static; text-align: left; vertical-align: middle; white-space: normal; }
    tbody tr:last-child th.run { border-bottom: 0; }
    tbody tr:hover th.run, tbody tr:focus-within th.run { background: var(--surface-subtle); }
    .title { color: var(--text); display: block; font: var(--text-label); overflow: hidden; text-decoration: none; text-overflow: ellipsis; white-space: nowrap; }
    .title:hover { text-decoration: underline; }
    .title:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; border-radius: 4px; }
    .sub { color: var(--text-muted); display: block; font: var(--text-meta); }
    .id { color: var(--text-muted); display: block; font-family: var(--font-mono); font-size: .75rem; max-width: 20rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .missing { align-items: center; color: var(--warning-text); display: inline-flex; font: var(--text-meta); font-weight: 600; gap: 4px; margin-top: 2px; }
    .nowrap { white-space: nowrap; }
    .mono { font-family: var(--font-mono); font-size: .8125rem; white-space: nowrap; }
    .skeleton-row .bar { background: var(--surface-sunken); border-radius: var(--r-sm); display: block; height: 20px; width: 80%; }
    @media (prefers-reduced-motion: no-preference) {
      .skeleton-row .bar { animation: obs-pulse 1.4s ease-in-out infinite; }
      @keyframes obs-pulse { 50% { opacity: .5; } }
    }
  `],
})
export class ObsAllRunsTableComponent {
  @Input() rows: ReadonlyArray<AllRunsRow> = [];
  @Input() technical = false;
  /** Row skeletons under the rows while the first page or the next page loads. */
  @Input() loading = false;
}
