import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output, computed, inject, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { RouterLink } from '@angular/router';
import type { ComponentDependencyTopology } from '@aura/observatory-api-client';
import { AuraPreferencesService, ErrorStateComponent, PillComponent, SkeletonComponent, StatusMessageComponent, TableBoxComponent } from '@aura/shared/ui';
import { connectionRows, usedByCards, usesCards, type ConnectionCard } from './parts-view';

/** How parts connect (OBS-M-05): "Uses" and "Used by" cards, then every connection in a table. */
@Component({
  selector: 'obs-part-connections',
  standalone: true,
  imports: [NgTemplateOutlet, RouterLink, ErrorStateComponent, PillComponent, SkeletonComponent, StatusMessageComponent, TableBoxComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="block" aria-labelledby="part-connections-title">
      <div class="head">
        <h2 id="part-connections-title">How parts connect</h2>
        @if (topologyState(); as topology) {
          <span class="meta">{{ topology.nodes.length }} {{ topology.nodes.length === 1 ? 'part' : 'parts' }}, up to 2 steps away</span>
        }
      </div>
      @if (loading) {
        <div class="columns" role="status" aria-label="Loading how parts connect">
          <aura-skeleton variant="card" [count]="1" />
          <aura-skeleton variant="card" [count]="1" />
        </div>
      } @else if (failed) {
        <aura-error-state title="We couldn't load the connections" message="Try again in a moment." [compact]="true" [headingLevel]="2" (retry)="retry.emit()" />
      } @else if (topologyState(); as topology) {
        @if (topology.partial || topology.nodes.length >= 100) {
          <aura-status-message tone="warning" [title]="topology.nodes.length >= 100 ? 'Showing the closest 100 parts' : 'Some health numbers are missing'">
            Some health numbers aren't available, so those parts say "No data".
          </aura-status-message>
        }
        <div class="columns">
          <div class="column">
            <h3>Uses ({{ uses().length }})</h3>
            @for (card of uses(); track card.id + card.versionText) {
              <ng-container [ngTemplateOutlet]="cardTpl" [ngTemplateOutletContext]="{ $implicit: card }" />
            } @empty {
              <p class="meta">Nothing. This part works on its own.</p>
            }
          </div>
          <div class="column">
            <h3>Used by ({{ usedBy().length }})</h3>
            @for (card of usedBy(); track card.id + card.versionText) {
              <ng-container [ngTemplateOutlet]="cardTpl" [ngTemplateOutletContext]="{ $implicit: card }" />
            } @empty {
              <p class="meta">Nothing seen yet.</p>
            }
          </div>
        </div>
        @if (rows().length) {
          <details class="all">
            <summary>All connections ({{ rows().length }})</summary>
            <aura-table-box label="All connections" maxHeight="420px">
              <table class="aura-table">
                <thead><tr><th scope="col">From</th><th scope="col">To</th><th scope="col">Kind</th><th scope="col">Link</th><th scope="col">Status</th></tr></thead>
                <tbody>
                  @for (row of rows(); track row.key) {
                    <tr>
                      <td><span [attr.title]="row.fromId">{{ row.from }}</span></td>
                      <td><span [attr.title]="row.toId">{{ row.to }}</span></td>
                      <td>{{ row.kind }}</td>
                      <td>{{ row.link }}</td>
                      <td>{{ row.status }}</td>
                    </tr>
                  }
                </tbody>
              </table>
            </aura-table-box>
          </details>
        }
      }
    </section>

    <ng-template #cardTpl let-card>
      @if (card.link) {
        <a class="card interactive" [routerLink]="card.link" [attr.title]="card.id">
          <span class="card-name">{{ card.name }}</span>
          <span class="meta">{{ card.versionText }}</span>
          <aura-pill [tone]="card.health.tone">{{ card.health.word }}</aura-pill>
        </a>
      } @else {
        <div class="card" [attr.title]="card.id">
          <span class="card-name">{{ card.name }}</span>
          <span class="meta">{{ card.versionText }}</span>
          <aura-pill [tone]="card.health.tone">{{ card.health.word }}</aura-pill>
        </div>
      }
      @if (prefs.showTechnicalDetails()) { <span class="meta mono">{{ card.id }}</span> }
    </ng-template>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .block { display: grid; gap: var(--space-3); min-width: 0; }
    .head { align-items: baseline; display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-4); justify-content: space-between; }
    h2 { font: var(--text-card-title); margin: 0; }
    h3 { color: var(--text-muted); font: var(--text-label); margin: 0; }
    .meta { color: var(--text-muted); font: var(--text-meta); overflow-wrap: anywhere; }
    .mono { font-family: var(--font-mono); }
    .columns { display: grid; gap: var(--space-4); grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .column { display: grid; align-content: start; gap: var(--space-2); min-width: 0; }
    .card { align-items: center; background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-md); color: var(--text); display: grid; gap: 2px var(--space-2); grid-template-columns: minmax(0, 1fr) auto; min-height: 44px; padding: var(--space-3); text-decoration: none; }
    .card .meta { grid-column: 1; }
    .card aura-pill { grid-column: 2; grid-row: 1 / span 2; }
    .card.interactive:hover { border-color: var(--control-border); background: var(--surface-subtle); }
    .card-name { font: var(--text-label); overflow-wrap: anywhere; }
    .all summary { color: var(--accent-text, var(--accent)); cursor: pointer; font: var(--text-label); min-height: 24px; }
    .all aura-table-box { margin-top: var(--space-3); }
    table { min-width: 36rem; }
    @media (max-width: 760px) { .columns { grid-template-columns: minmax(0, 1fr); } }
  `],
})
export class ObsPartConnectionsComponent {
  // Decorator inputs (not input()): the vitest JIT renderer only binds decorator metadata.
  @Input() set topology(value: ComponentDependencyTopology | null) { this.topologyState.set(value); }
  @Input() loading = false;
  @Input() failed = false;
  @Output() readonly retry = new EventEmitter<void>();

  readonly prefs = inject(AuraPreferencesService);
  readonly topologyState = signal<ComponentDependencyTopology | null>(null);
  readonly uses = computed<ReadonlyArray<ConnectionCard>>(() => { const t = this.topologyState(); return t ? usesCards(t) : []; });
  readonly usedBy = computed<ReadonlyArray<ConnectionCard>>(() => { const t = this.topologyState(); return t ? usedByCards(t) : []; });
  readonly rows = computed(() => { const t = this.topologyState(); return t ? connectionRows(t) : []; });
}
