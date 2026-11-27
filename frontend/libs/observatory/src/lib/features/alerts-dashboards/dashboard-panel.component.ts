import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output, computed, signal } from '@angular/core';
import type { DashboardVisualization, SavedQueryDefinition } from '@aura/observatory-api-client';
import { ButtonComponent, PillComponent, SkeletonComponent, StatusMessageComponent } from '@aura/shared/ui';
import type { DashboardExecution, DashboardExecutionResult } from '../operations/operations-workspace.store';
import { ObsDashboardPanelAnalyticsComponent } from './dashboard-panel-analytics.component';
import { ObsDashboardPanelTablesComponent } from './dashboard-panel-tables.component';
import { panelDataFrom, panelSubtitle, panelViewState, visualizationLabel } from './dashboard-view-models';

/** Why a panel has nothing to run: its saved view is gone, or it is a ready-made panel. */
export type PanelGap = 'missing-query' | 'preset' | null;

/**
 * One dashboard panel (OBS-M-13). Loads, fails and retries on its own: skeleton; "can't be shown"
 * (incompatible, no button); "couldn't refresh" with the earlier numbers and Retry panel;
 * "We couldn't get numbers" without retry when nothing earlier exists.
 */
@Component({
  selector: 'obs-dashboard-panel',
  standalone: true,
  imports: [ButtonComponent, PillComponent, SkeletonComponent, StatusMessageComponent, ObsDashboardPanelAnalyticsComponent, ObsDashboardPanelTablesComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <article class="panel" [attr.aria-labelledby]="headingId()" [attr.aria-busy]="viewState() === 'loading' || viewState() === 'refreshing' ? 'true' : null">
      <header class="panel-head">
        <div class="titles">
          <h2 class="panel-title" [id]="headingId()">{{ titleState() }}</h2>
          <p class="subtitle">{{ subtitle() }}</p>
        </div>
        @if (dataFrom()) { <span class="data-from">{{ dataFrom() }}</span> }
      </header>

      @if (gapState() === 'preset') {
        <div class="gap" role="status">
          <aura-pill tone="neutral" [dot]="false">Numbers not available yet</aura-pill>
          <span>Ready-made panels can't fetch numbers yet.</span>
        </div>
      } @else if (gapState() === 'missing-query') {
        <div class="gap" role="status">
          <strong>We couldn't get numbers for this panel</strong>
          <span>Its saved view may have been removed. Make a new dashboard from a saved view.</span>
        </div>
      } @else {
        @switch (viewState()) {
          @case ('loading') {
            <div>
              <span class="sr-only">Loading {{ titleState() }}</span>
              <aura-skeleton variant="block" height="7rem" />
            </div>
          }
          @case ('incompatible') {
            <div class="gap" role="status">
              <strong>This panel can't be shown</strong>
              <span>Its saved view doesn't work as {{ article() }} {{ kindName() }}. Make a new dashboard with a table panel instead.</span>
            </div>
          }
          @case ('no-numbers') {
            <div class="gap" role="status">
              <strong>We couldn't get numbers for this panel</strong>
              <span>The service didn't send anything we can show. Nothing earlier to fall back on.</span>
            </div>
          }
          @default {
            @if (viewState() === 'refresh-failed') {
              <aura-status-message tone="warning" title="This panel couldn't refresh">
                <span>Showing the numbers from {{ dataFromTime() }}.</span>
                <button auraButton type="button" size="sm" icon="refresh" class="retry" (click)="retry.emit()">Retry panel</button>
              </aura-status-message>
            }
            @if (viewState() === 'refreshing') { <p class="refreshing" role="status">Refreshing… the numbers below are from {{ dataFromTime() }}.</p> }
            @if (partial()) { <p class="refreshing">Some numbers are missing from this panel.</p> }
            @if (executionState()?.snapshot; as snapshot) {
              <obs-dashboard-panel-analytics [snapshot]="snapshot" [visualization]="visualizationState()" [title]="titleState()" />
            } @else if (tableResult(); as result) {
              <obs-dashboard-panel-tables [result]="result" [title]="titleState()" />
            }
          }
        }
      }
    </article>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .panel { background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-lg); display: flex; flex-direction: column; gap: var(--space-3); height: 100%; min-width: 0; padding: var(--space-4); }
    .panel-head { align-items: flex-start; display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-3); justify-content: space-between; }
    .titles { min-width: 0; }
    .panel-title { font: var(--text-card-title); margin: 0; overflow-wrap: anywhere; }
    .subtitle, .data-from, .refreshing { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    .data-from { white-space: nowrap; }
    .gap { background: var(--surface-subtle); border-radius: var(--r-sm); color: var(--text-muted); display: flex; flex-direction: column; align-items: flex-start; gap: var(--space-1); padding: var(--space-4); }
    .gap strong { color: var(--text); font: var(--text-label); }
    .retry { margin-left: var(--space-3); }
    .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
  `],
})
export class ObsDashboardPanelComponent {
  // Decorator inputs/outputs (not input()/output()): the vitest JIT setup only sees decorator metadata.
  readonly panelIdState = signal('');
  readonly titleState = signal('');
  readonly visualizationState = signal<DashboardVisualization>('table');
  readonly definitionState = signal<SavedQueryDefinition | null>(null);
  readonly executionState = signal<DashboardExecution | null>(null);
  readonly gapState = signal<PanelGap>(null);
  @Input({ required: true }) set panelId(value: string) { this.panelIdState.set(value); }
  @Input({ required: true }) set title(value: string) { this.titleState.set(value); }
  @Input({ required: true }) set visualization(value: DashboardVisualization) { this.visualizationState.set(value); }
  @Input() set definition(value: SavedQueryDefinition | null) { this.definitionState.set(value); }
  @Input() set execution(value: DashboardExecution | null) { this.executionState.set(value); }
  @Input() set gap(value: PanelGap) { this.gapState.set(value); }
  @Output() readonly retry = new EventEmitter<void>();

  readonly headingId = computed(() => `panel-${this.panelIdState()}`);
  readonly subtitle = computed(() => panelSubtitle(this.visualizationState(), this.definitionState()));
  readonly viewState = computed(() => {
    const execution = this.executionState();
    return execution ? panelViewState(execution) : 'loading';
  });
  readonly dataFrom = computed(() => {
    const execution = this.executionState();
    return execution && this.gapState() === null && this.viewState() !== 'loading' ? panelDataFrom(execution) : null;
  });
  readonly dataFromTime = computed(() => this.dataFrom()?.replace(/^Data from /, '') ?? 'earlier');
  readonly partial = computed(() => {
    const execution = this.executionState();
    return !!execution && (execution.state === 'partial' || !!execution.snapshot?.partial);
  });
  readonly tableResult = computed(() => {
    const result = this.executionState()?.result;
    return result && result.kind !== 'analytics' ? (result as Exclude<DashboardExecutionResult, { kind: 'analytics' }>) : null;
  });
  readonly kindName = computed(() => visualizationLabel(this.visualizationState()).toLowerCase());
  readonly article = computed(() => (/^[aeiou]/.test(this.kindName()) ? 'an' : 'a'));
}
