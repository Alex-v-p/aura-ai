import { ChangeDetectionStrategy, Component, Input, computed, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import type { WorkflowMonitoringSnapshot } from '@aura/observatory-api-client';
import { PillComponent, TableBoxComponent } from '@aura/shared/ui';
import { ObsStatTileComponent } from '../../ui/obs-stat-tile.component';
import { latencyCards, lifecycleGroups, lifecycleRows, summaryTiles, type LatencyCard } from './automations-view';

/** Automations summaries (OBS-M-06): tiles, "What happened" counts and "How long steps took". */
@Component({
  selector: 'obs-automations-overview',
  standalone: true,
  imports: [NgTemplateOutlet, PillComponent, TableBoxComponent, ObsStatTileComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="tiles" role="list" aria-label="Automations summary">
      @for (tile of tiles(); track tile.key) {
        <obs-stat-tile role="listitem" [label]="tile.label" [value]="tile.value" [note]="tile.note || null" [tone]="tile.tone" />
      }
    </div>

    <section class="block" aria-labelledby="automations-happened-title">
      <h2 id="automations-happened-title">What happened</h2>
      <p class="hint">Counts in this period</p>
      <aura-table-box class="wide-only" label="What happened, counts in this period">
        <table class="aura-table">
          <thead><tr><th scope="col">Kind of step</th><th scope="col">Result</th><th scope="col" class="r">Count</th></tr></thead>
          <tbody>
            @for (row of lifecycle(); track row.key) {
              <tr>
                <th scope="row">{{ row.kind }}@if (row.hint) { <span class="sub">{{ row.hint }}</span> }</th>
                <td><aura-pill [tone]="row.tone">{{ row.outcome }}</aura-pill>@if (row.partial) { <span class="sub">partly recorded</span> }</td>
                <td class="r num">{{ row.count }}</td>
              </tr>
            } @empty {
              <tr><td colspan="3" class="empty">No steps were recorded in this period.</td></tr>
            }
          </tbody>
        </table>
      </aura-table-box>
      <ul class="cards phone-only" aria-label="What happened, counts in this period">
        @for (group of groups(); track group.kind) {
          <li><strong>{{ group.kind }}</strong><span class="sub">{{ group.line }}</span></li>
        } @empty {
          <li class="empty">No steps were recorded in this period.</li>
        }
      </ul>
    </section>

    <section class="block" aria-labelledby="automations-latency-title">
      <h2 id="automations-latency-title">How long steps took</h2>
      <p class="hint">Typical = half were faster · slow end = 1 in 20 took longer</p>
      <div class="latency">
        @for (card of latency().main; track card.key) {
          <ng-container *ngTemplateOutlet="latencyCard; context: { $implicit: card }" />
        } @empty {
          <p class="empty">No step times were reported for this period.</p>
        }
      </div>
      @if (latency().more.length) {
        <details class="more">
          <summary>{{ latency().more.length }} more kinds of step</summary>
          <div class="latency">
            @for (card of latency().more; track card.key) {
              <ng-container *ngTemplateOutlet="latencyCard; context: { $implicit: card }" />
            }
          </div>
        </details>
      }
    </section>

    <ng-template #latencyCard let-card>
      <article class="latency-card" [attr.aria-label]="card.name">
        <div class="latency-head"><h3>{{ card.name }}</h3><span class="sub">{{ card.measured }}</span></div>
        <dl>
          <div><dt>Typical</dt><dd class="num">{{ card.typical }}</dd></div>
          <div><dt>Slow end</dt><dd class="num">{{ card.slowEnd }}</dd></div>
          <div><dt>Longest</dt><dd class="num">{{ card.longest }}</dd></div>
          <div><dt>Times</dt><dd class="num">{{ card.times }}</dd></div>
        </dl>
      </article>
    </ng-template>
  `,
  styles: [`
    :host { display: grid; gap: var(--space-8); min-width: 0; }
    .tiles { display: grid; gap: var(--space-3); grid-template-columns: repeat(4, minmax(0, 1fr)); }
    .block { display: grid; gap: var(--space-3); min-width: 0; }
    h2 { font: var(--text-card-title); margin: 0; }
    h3 { font: var(--text-label); margin: 0; }
    .hint, .sub, .empty { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    .sub { display: block; font-weight: 400; }
    .cards { display: none; gap: var(--space-2); list-style: none; margin: 0; padding: 0; }
    .cards li { background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-md); display: grid; gap: 2px; padding: var(--space-3); }
    .latency { display: grid; gap: var(--space-3); grid-template-columns: repeat(auto-fit, minmax(min(16rem, 100%), 1fr)); }
    .latency-card { background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-md); display: grid; gap: var(--space-3); padding: var(--space-4); }
    .latency-head { display: grid; gap: 2px; }
    dl { display: grid; gap: var(--space-2); grid-template-columns: repeat(4, minmax(0, 1fr)); margin: 0; }
    dl div { display: grid; gap: 2px; min-width: 0; }
    dt { color: var(--text-muted); font: var(--text-meta); }
    dd { font: var(--text-label); margin: 0; }
    .more summary { color: var(--accent-text, var(--accent)); cursor: pointer; font: var(--text-label); min-height: 24px; }
    .more .latency { margin-top: var(--space-3); }
    @media (max-width: 1000px) { .tiles { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
    @media (max-width: 760px) {
      .wide-only { display: none; }
      .cards.phone-only { display: grid; }
      dl { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    }
  `],
})
export class ObsAutomationsOverviewComponent {
  /** Decorator input (not `input()`): the vitest JIT renderer only binds decorator metadata. */
  @Input({ required: true }) set snapshot(value: WorkflowMonitoringSnapshot) { this.state.set(value); }
  private readonly state = signal<WorkflowMonitoringSnapshot | null>(null);

  readonly tiles = computed(() => { const s = this.state(); return s ? summaryTiles(s) : []; });
  readonly lifecycle = computed(() => lifecycleRows(this.state()?.lifecycleCounts ?? []));
  readonly groups = computed(() => lifecycleGroups(this.state()?.lifecycleCounts ?? []));
  readonly latency = computed<{ readonly main: ReadonlyArray<LatencyCard>; readonly more: ReadonlyArray<LatencyCard> }>(() => latencyCards(this.state()?.latencySummaries ?? []));
}
