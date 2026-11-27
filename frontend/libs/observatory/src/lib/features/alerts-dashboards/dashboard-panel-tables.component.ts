import { ChangeDetectionStrategy, Component, Input, computed, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { PillComponent, TableBoxComponent } from '@aura/shared/ui';
import { formatDurationMs } from '../../observatory-models';
import type { DashboardExecutionResult } from '../operations/operations-workspace.store';
import { dayTime, partName, runStatusLabel, runStatusTone } from './alerts-view-models';
import {
  availabilityLabel, healthRows, outcomeLabel, regressionDecisionLabel, regressionDecisionTone, regressionEvidenceLabel,
} from './dashboard-view-models';

type TableResult = Exclude<DashboardExecutionResult, { kind: 'analytics' }>;
const EMPTY_RESULT: TableResult = { kind: 'run_search', value: { items: [], nextCursor: null, snapshotAt: '', latestObservationId: null } };

/**
 * Table panels (OBS-M-13): runs, runs with step details, two runs side by side, quality drops and
 * part health. Run tables have no time column because run search items carry no timestamp.
 */
@Component({
  selector: 'obs-dashboard-panel-tables',
  standalone: true,
  imports: [RouterLink, PillComponent, TableBoxComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @switch (resultState().kind) {
      @case ('run_search') {
        @if (!runs().length) { <p class="empty" role="status">No runs matched this saved view.</p> } @else {
          <aura-table-box [label]="titleState()">
            <table class="aura-table">
              <thead><tr><th scope="col">Result</th><th scope="col">Part of Aura</th><th scope="col">Model</th><th scope="col">Release</th><th scope="col" class="r">Took</th><th scope="col">Open</th></tr></thead>
              <tbody>
                @for (run of runs(); track run.id) {
                  <tr>
                    <td><aura-pill [tone]="run.tone">{{ run.status }}</aura-pill></td>
                    <th scope="row" [attr.title]="run.rawParts">{{ run.parts }}</th>
                    <td>{{ run.model }}</td>
                    <td>{{ run.release }}</td>
                    <td class="num r">{{ run.took }}</td>
                    <td><a [routerLink]="run.route">Open run<span class="sr-only">: {{ run.parts }}, {{ run.status }}</span></a></td>
                  </tr>
                }
              </tbody>
            </table>
          </aura-table-box>
        }
      }
      @case ('trace_search') {
        @if (!runs().length) { <p class="empty" role="status">No runs with step details matched this saved view.</p> } @else {
          <aura-table-box [label]="titleState()">
            <table class="aura-table">
              <thead><tr><th scope="col">Result</th><th scope="col">Part of Aura</th><th scope="col">Model</th><th scope="col" class="r">Took</th><th scope="col">Actions</th></tr></thead>
              <tbody>
                @for (run of runs(); track run.id) {
                  <tr>
                    <td><aura-pill [tone]="run.tone">{{ run.status }}</aura-pill></td>
                    <th scope="row" [attr.title]="run.rawParts">{{ run.parts }}</th>
                    <td>{{ run.model }}</td>
                    <td class="num r">{{ run.took }}</td>
                    <td class="actions">
                      <a [routerLink]="run.route">Open run<span class="sr-only">: {{ run.parts }}</span></a>
                      @if (run.hasSteps) {
                        <a [routerLink]="run.stepsRoute">Open steps<span class="sr-only">: {{ run.parts }}</span></a>
                      } @else {
                        <span class="muted">No steps saved</span>
                      }
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </aura-table-box>
        }
      }
      @case ('run_comparison') {
        <aura-table-box [label]="titleState()">
          <table class="aura-table">
            <thead><tr><th scope="col">Which one</th><th scope="col">Result</th><th scope="col">Answer</th><th scope="col" class="r">Took</th><th scope="col">Saved details</th><th scope="col">Complete or partial</th><th scope="col">Open</th></tr></thead>
            <tbody>
              @for (side of sides(); track side.name) {
                <tr>
                  <th scope="row">{{ side.name }}</th>
                  <td><aura-pill [tone]="side.tone">{{ side.status }}</aura-pill></td>
                  <td>{{ side.outcome }}</td>
                  <td class="num r">{{ side.took }}</td>
                  <td>{{ side.evidence }}</td>
                  <td>{{ side.partial }}</td>
                  <td><a [routerLink]="side.route">Open run<span class="sr-only">: {{ side.name }}</span></a></td>
                </tr>
              }
            </tbody>
          </table>
        </aura-table-box>
        <p class="muted">For the full comparison, open <a routerLink="/more/compare">Compare two runs</a>.</p>
      }
      @case ('regression_search') {
        @if (!regressions().length) { <p class="empty" role="status">No quality drops matched this saved view.</p> } @else {
          <aura-table-box [label]="titleState()">
            <table class="aura-table">
              <thead><tr><th scope="col">What was decided</th><th scope="col">Evidence</th><th scope="col">When</th></tr></thead>
              <tbody>
                @for (row of regressions(); track row.id) {
                  <tr>
                    <td><aura-pill [tone]="row.tone">{{ row.decision }}</aura-pill></td>
                    <td>{{ row.evidence }}</td>
                    <td>{{ row.when }}</td>
                  </tr>
                }
              </tbody>
            </table>
          </aura-table-box>
        }
        <p class="muted">Which check each drop belongs to shows in Quality. <a routerLink="/quality">Open Quality</a></p>
      }
      @case ('component_health') {
        @if (!health().length) { <p class="empty" role="status">No hourly numbers for this part in this period.</p> } @else {
          <aura-table-box [label]="titleState()">
            <table class="aura-table">
              <thead><tr><th scope="col">Hour</th><th scope="col" class="r">Uses</th><th scope="col" class="r">Typical</th><th scope="col" class="r">Slow end</th><th scope="col" class="r">Failed</th></tr></thead>
              <tbody>
                @for (row of health(); track row.key) {
                  <tr><th scope="row">{{ row.hour }}</th><td class="num r">{{ row.uses }}</td><td class="num r">{{ row.typical }}</td><td class="num r">{{ row.slowEnd }}</td><td class="num r">{{ row.failed }}</td></tr>
                }
              </tbody>
            </table>
          </aura-table-box>
        }
      }
    }
  `,
  styles: [`
    :host { display: flex; flex-direction: column; gap: var(--space-2); min-width: 0; }
    .empty, .muted { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    .muted a, td a { color: var(--accent-text); }
    th[scope="row"] { font-weight: 500; }
    .actions { display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-3); white-space: nowrap; }
    .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
  `],
})
export class ObsDashboardPanelTablesComponent {
  // Decorator inputs (not input()): the vitest JIT setup only sees decorator metadata.
  readonly resultState = signal<TableResult>(EMPTY_RESULT);
  readonly titleState = signal('');
  @Input({ required: true }) set result(value: TableResult) { this.resultState.set(value); }
  @Input({ required: true }) set title(value: string) { this.titleState.set(value); }

  readonly runs = computed(() => {
    const result = this.resultState();
    if (result.kind !== 'run_search' && result.kind !== 'trace_search') return [];
    return result.value.items.map((run) => ({
      id: run.runId,
      status: runStatusLabel(run.status),
      tone: runStatusTone(run.status),
      parts: run.componentIds.length ? run.componentIds.map(partName).join(', ') : 'Unknown part',
      rawParts: run.componentIds.join(', '),
      model: run.model ?? 'None',
      release: run.deploymentId,
      took: formatDurationMs(run.durationMs),
      route: `/problems/${encodeURIComponent(run.runId)}`,
      stepsRoute: `/problems/${encodeURIComponent(run.runId)}/steps`,
      hasSteps: !!run.traceId,
    }));
  });

  readonly sides = computed(() => {
    const result = this.resultState();
    if (result.kind !== 'run_comparison') return [];
    return [result.value.left, result.value.right].map((side, index) => ({
      name: index === 0 ? 'Run A' : 'Run B',
      status: runStatusLabel(side.status),
      tone: runStatusTone(side.status),
      outcome: outcomeLabel(side.outcome),
      took: formatDurationMs(side.durationMs),
      evidence: availabilityLabel(side.evidence),
      partial: side.partial ? 'Partial' : 'Complete',
      route: `/problems/${encodeURIComponent(side.runId)}`,
    }));
  });

  readonly regressions = computed(() => {
    const result = this.resultState();
    if (result.kind !== 'regression_search') return [];
    return [...result.value.items]
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
      .map((item) => ({
        id: item.regressionId,
        decision: regressionDecisionLabel(item.decision),
        tone: regressionDecisionTone(item.decision),
        evidence: regressionEvidenceLabel(item.evidenceState),
        when: dayTime(item.createdAt).replace(/^today/, 'Today'),
      }));
  });

  readonly health = computed(() => {
    const result = this.resultState();
    return result.kind === 'component_health' ? healthRows(result.value.points) : [];
  });
}
