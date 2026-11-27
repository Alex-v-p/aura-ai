import { ChangeDetectionStrategy, Component, EventEmitter, Output, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuraPreferencesService, ButtonComponent, CardComponent, EmptyStateComponent, IconComponent, SkeletonComponent, TruncateComponent } from '@aura/shared/ui';
import { OperationsWorkspaceStore } from '../operations/operations-workspace.store';
import { plural } from '../../ui/obs-format';
import { DASHBOARDS_PAGE_SIZE, dashboardRows, presetCards } from './alerts-view-models';

/**
 * Dashboards list (OBS-M-12): your own dashboards (20 at a time) and the ready-made ones.
 * Used by the hub (`/more/alerts`, which opens on Dashboards) and by `/more/alerts/dashboards`.
 */
@Component({
  selector: 'obs-dashboards-section',
  standalone: true,
  imports: [RouterLink, ButtonComponent, CardComponent, EmptyStateComponent, IconComponent, SkeletonComponent, TruncateComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="block" aria-labelledby="own-dashboards-title">
      <div class="block-head">
        <h2 id="own-dashboards-title">Your dashboards</h2>
        @if (loaded()) { <span class="meta">{{ countLabel() }}</span> }
      </div>
      @if (!loaded() && store.state() === 'loading') {
        <div aria-busy="true">
          <span class="sr-only">Loading dashboards</span>
          <aura-skeleton variant="row" [count]="3" />
        </div>
      } @else if (!loaded()) {
        <p class="meta">We couldn't load your dashboards. Use Refresh to try again.</p>
      } @else if (!rows().length) {
        <aura-empty-state
          icon="list-checks"
          title="No dashboards yet"
          message="Put the charts you check most on one page. Start from a saved view."
          [headingLevel]="3"
        >
          <button auraButton type="button" variant="primary" icon="plus" (click)="create.emit()">New dashboard</button>
        </aura-empty-state>
      } @else {
        <ul class="rows" role="list">
          @for (row of shownRows(); track row.id) {
            <li>
              <a class="row-link" [routerLink]="row.route">
                <span class="row-main">
                  <aura-truncate class="row-name" [text]="row.name" />
                  <span class="meta">{{ row.meta }}</span>
                </span>
                @if (row.firstPanel) { <span class="row-panel">{{ row.firstPanel }}</span> }
                @if (showIds()) { <code class="row-id">{{ row.id }} · v{{ row.version }}</code> }
                <aura-icon name="chevron-right" [size]="16" />
              </a>
            </li>
          }
        </ul>
        @if (rows().length > shown()) {
          <div class="more">
            <span class="meta">Showing {{ shownRows().length }} of {{ rows().length }}</span>
            <button auraButton type="button" size="sm" (click)="showMore()">Show more</button>
          </div>
        }
      }
    </section>

    <section class="block" aria-labelledby="ready-made-title">
      <div class="block-head">
        <h2 id="ready-made-title">Ready-made dashboards</h2>
        <span class="meta">Come with Aura and can't be changed</span>
      </div>
      @if (!presetsLoaded()) {
        <div aria-busy="true">
          <span class="sr-only">Loading ready-made dashboards</span>
          <aura-skeleton variant="card" [count]="2" />
        </div>
      } @else if (presetsFailed()) {
        <p class="meta">We couldn't load the ready-made dashboards. Use Refresh to try again.</p>
      } @else if (!presets().length) {
        <p class="meta">No ready-made dashboards came with this Observatory.</p>
      } @else {
        <ul class="cards" role="list">
          @for (preset of presets(); track preset.id) {
            <li>
              <a class="card-link" [routerLink]="preset.route">
                <aura-card variant="interactive" padding="sm">
                  <span class="card-title">{{ preset.name }}</span>
                  <span class="card-text">{{ preset.description }}</span>
                  <span class="meta">{{ preset.panels }}</span>
                  @if (showIds()) { <code class="row-id">{{ preset.id }} · {{ preset.kind }} · v{{ preset.version }}</code> }
                </aura-card>
              </a>
            </li>
          }
        </ul>
      }
    </section>
  `,
  styles: [`
    :host { display: flex; flex-direction: column; gap: var(--space-8); min-width: 0; }
    .block { display: flex; flex-direction: column; gap: var(--space-3); min-width: 0; }
    .block-head { align-items: baseline; display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-3); justify-content: space-between; }
    h2 { font: var(--text-section); margin: 0; }
    .meta { color: var(--text-muted); font: var(--text-meta); }
    .rows { border: 1px solid var(--border); border-radius: var(--r-md); list-style: none; margin: 0; overflow: hidden; padding: 0; }
    .rows li + li { border-top: 1px solid var(--border); }
    .row-link {
      align-items: center; background: var(--surface); color: var(--text); display: flex; gap: var(--space-4);
      min-height: 56px; padding: var(--space-3) var(--space-4); text-decoration: none;
    }
    .row-link:hover { background: var(--surface-subtle); }
    .row-link:focus-visible { outline: 2px solid var(--focus); outline-offset: -2px; }
    .row-main { display: flex; flex: 1 1 auto; flex-direction: column; gap: 2px; min-width: 0; }
    .row-name { font: var(--text-label); }
    .row-panel { color: var(--text-muted); flex: 0 1 16rem; font: var(--text-meta); min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .row-id { color: var(--text-muted); font-family: var(--font-mono); font-size: .75rem; overflow-wrap: anywhere; }
    .more { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-3); justify-content: space-between; }
    .cards { display: grid; gap: var(--space-4); grid-template-columns: repeat(auto-fill, minmax(min(15rem, 100%), 1fr)); list-style: none; margin: 0; padding: 0; }
    .card-link { border-radius: var(--r-md); color: inherit; display: block; height: 100%; text-decoration: none; }
    .card-link:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
    .card-link aura-card { height: 100%; }
    .card-title { display: block; font: var(--text-card-title); margin-bottom: var(--space-1); }
    .card-text { color: var(--text-muted); display: block; margin-bottom: var(--space-2); }
    .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
    @media (max-width: 560px) { .row-panel { display: none; } }
  `],
})
export class ObsDashboardsSectionComponent {
  readonly store = inject(OperationsWorkspaceStore);
  private readonly preferences = inject(AuraPreferencesService);
  /** "New dashboard" from the empty state. */
  @Output() readonly create = new EventEmitter<void>();

  readonly shown = signal(DASHBOARDS_PAGE_SIZE);
  readonly loaded = computed(() => this.store.data().dashboards !== null);
  readonly presetsLoaded = computed(() => this.store.data().presets !== null || this.store.state() !== 'loading');
  readonly presetsFailed = computed(() => this.store.data().presets === null && this.store.state() !== 'loading');
  readonly rows = computed(() => dashboardRows(this.store.data().dashboards?.items ?? []));
  readonly shownRows = computed(() => this.rows().slice(0, this.shown()));
  readonly countLabel = computed(() => plural(this.rows().length, 'dashboard'));
  readonly presets = computed(() => presetCards(this.store.data().presets?.items ?? []));
  readonly showIds = computed(() => this.preferences.showTechnicalDetails());

  showMore(): void { this.shown.update((value) => value + DASHBOARDS_PAGE_SIZE); }
}
