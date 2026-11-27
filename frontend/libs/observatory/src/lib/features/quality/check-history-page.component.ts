import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  AuraInputDirective,
  AuraPreferencesService,
  ButtonComponent,
  ChipComponent,
  EmptyStateComponent,
  FieldComponent,
  LoadMoreComponent,
  LoadingStateComponent,
  PageComponent,
  PageHeaderComponent,
  PillComponent,
  StatusMessageComponent,
} from '@aura/shared/ui';
import { connectEvaluationWorkspace } from '../evaluation/evaluation-workspace.store';
import { checkRunGroups, checkSetOptions, setupChangeRows } from './check-history-view';
import { ObsQualityBreadcrumbComponent } from './quality-breadcrumb.component';
import { ObsQualityDataBannerComponent } from './quality-data-banner.component';

type HistoryView = 'runs' | 'setup';

/**
 * Check history (OBS-Q-04, boards W2ObsQHistory, W2ObsQStatesQuality2): every check run newest
 * first, filterable by check set, and the "Setup changes" chip (the old Evaluation history).
 */
@Component({
  selector: 'obs-check-history-page',
  standalone: true,
  imports: [
    RouterLink,
    AuraInputDirective,
    ButtonComponent,
    ChipComponent,
    EmptyStateComponent,
    FieldComponent,
    LoadMoreComponent,
    LoadingStateComponent,
    PageComponent,
    PageHeaderComponent,
    PillComponent,
    StatusMessageComponent,
    ObsQualityBreadcrumbComponent,
    ObsQualityDataBannerComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-page>
      <obs-quality-breadcrumb [items]="crumbs" />
      <aura-page-header title="Check history" description="Every check run, newest first.">
        <a auraButton variant="primary" icon="play" routerLink="/quality" [queryParams]="{ run: 'checks' }">Run checks now</a>
      </aura-page-header>

      <obs-quality-data-banner [handledScopes]="handledScopes()" />

      <div class="bar">
        <div class="chips" role="group" aria-label="Show">
          <button auraChip type="button" [selected]="view() === 'runs'" (click)="view.set('runs')">Check runs</button>
          <button auraChip type="button" [selected]="view() === 'setup'" (click)="view.set('setup')">Setup changes</button>
        </div>
        @if (view() === 'runs' && setOptions().length > 1) {
          <aura-field label="Check set" for="history-check-set" hideLabel>
            <select auraInput id="history-check-set" (change)="onFilter($event)">
              <option value="" [selected]="!filter()">All check sets</option>
              @for (option of setOptions(); track option.value) {
                <option [value]="option.value" [selected]="filter() === option.value">{{ option.label }}</option>
              }
            </select>
          </aura-field>
        }
      </div>

      @if (scopeRejected()) {
        <aura-status-message tone="danger" title="History could not be loaded" live="assertive">
          <p class="msg">The rest of Quality still works. You can retry just the history.</p>
          <div class="acts">
            <button auraButton size="sm" variant="primary" type="button" [busy]="retrying()" (click)="retryScope()">Retry history</button>
            <button auraButton size="sm" type="button" [disabled]="retrying()" (click)="store.load()">Retry all</button>
          </div>
        </aura-status-message>
      } @else if (scopePartial()) {
        <aura-status-message tone="warning" title="History is incomplete">
          <p class="msg">Some rows did not arrive. This does not mean checks are broken.</p>
          <div class="acts">
            <button auraButton size="sm" type="button" [busy]="retrying()" (click)="retryScope()">Retry history</button>
          </div>
        </aura-status-message>
      }

      @if (loading()) {
        <aura-loading-state label="Loading check history" skeleton="row" [count]="5" />
      } @else if (failedEmpty()) {
        <p class="note">The check history will show here once the Observatory answers.</p>
      } @else if (view() === 'runs') {
        @if (scopeRejected() && !groups().length) {
          <!-- The refused notice above says what to do. -->
        } @else if (!groups().length) {
          <aura-empty-state icon="history" title="No check runs yet" message="Each time checks run, the result is added here.">
            <a auraButton variant="primary" routerLink="/quality" [queryParams]="{ run: 'checks' }">Run checks now</a>
          </aura-empty-state>
        } @else {
          @for (group of groups(); track group.key) {
            <section class="day" [attr.aria-labelledby]="'history-day-' + group.key">
              <h2 class="day-title" [id]="'history-day-' + group.key">{{ group.label }}</h2>
              <ul class="rows" role="list">
                @for (row of group.rows; track row.resultId) {
                  <li>
                    <a class="row" [routerLink]="['/quality/runs', row.resultId]">
                      <span class="main">
                        <span class="name">{{ row.name }}</span>
                        <span class="meta">{{ row.time }} · {{ row.scores }}@if (row.partial) { · Some results missing }</span>
                      </span>
                      <aura-pill [tone]="row.statusTone">{{ row.status }}</aura-pill>
                    </a>
                  </li>
                }
              </ul>
            </section>
          }
          <p class="note">Pass rate per run isn't tracked yet. Open a run to see its scores.</p>
          <aura-load-more
            [shown]="runCount()"
            [hasMore]="!!store.data().results?.nextCursor"
            [loading]="store.busyAction() === 'load-more:results'"
            itemLabel="check runs"
            (loadMore)="store.loadMore('results')"
          />
        }
      } @else {
        @if (scopeRejected() && !setupRows().length) {
          <!-- The refused notice above says what to do. -->
        } @else if (!setupRows().length) {
          <aura-empty-state icon="history" title="No setup changes yet" message="Changes to test question sets, check suites, jobs and judges show up here." />
        } @else {
          <ul class="rows boxed" role="list">
            @for (row of setupRows(); track row.historyId) {
              <li class="row static" [attr.title]="technical() ? row.raw : null">
                <span class="main">
                  <span class="name">{{ row.title }}</span>
                  <span class="meta">{{ row.when }}</span>
                  @if (technical()) { <code class="raw">{{ row.raw }}</code> }
                </span>
                <aura-pill [tone]="row.changeTone" [dot]="false">{{ row.change }}</aura-pill>
              </li>
            }
          </ul>
          <aura-load-more
            [shown]="setupRows().length"
            [hasMore]="!!store.data().history?.nextCursor"
            [loading]="store.busyAction() === 'load-more:history'"
            itemLabel="changes"
            (loadMore)="store.loadMore('history')"
          />
        }
      }
    </aura-page>
  `,
  styles: [`
    :host { display: block; }
    .bar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--space-3); }
    .chips { display: flex; flex-wrap: wrap; gap: var(--space-2); }
    .msg { margin: 2px 0 0; }
    .acts { margin-top: var(--space-3); display: flex; flex-wrap: wrap; gap: var(--space-2); }
    .day { display: flex; flex-direction: column; gap: var(--space-2); }
    .day-title { margin: 0; font: var(--text-label); color: var(--text-muted); }
    .rows { list-style: none; margin: 0; padding: 0; border: 1px solid var(--border); border-radius: var(--r-md); background: var(--surface); overflow: hidden; }
    .rows li + li { border-top: 1px solid var(--border); }
    .row { display: flex; align-items: center; gap: var(--space-3); padding: 12px 16px; color: var(--text); text-decoration: none; min-height: 44px; box-sizing: border-box; }
    a.row:hover { background: var(--surface-subtle); }
    a.row:focus-visible { outline: 2px solid var(--focus); outline-offset: -2px; }
    .main { display: flex; flex-direction: column; min-width: 0; flex: 1 1 auto; }
    .name { font: var(--text-label); overflow-wrap: anywhere; }
    .meta { font: var(--text-meta); color: var(--text-muted); }
    .raw { font-family: var(--font-mono); font-size: 12px; color: var(--text-muted); overflow-wrap: anywhere; }
    .note { margin: 0; color: var(--text-muted); font: var(--text-meta); }
  `],
})
export class ObsCheckHistoryPageComponent {
  readonly store = connectEvaluationWorkspace();
  private readonly preferences = inject(AuraPreferencesService);

  readonly crumbs = [{ label: 'Quality', link: '/quality' }, { label: 'Check history' }];
  readonly view = signal<HistoryView>('runs');
  readonly filter = signal<string | null>(null);
  readonly technical = computed(() => this.preferences.showTechnicalDetails());

  readonly scope = computed(() => (this.view() === 'runs' ? 'results' : 'history'));
  /** Only the visible list's part is explained on the page; the banner keeps the other one. */
  readonly handledScopes = computed(() => [this.scope()]);
  /** The first load failed as a whole (nothing to show yet). */
  readonly failedEmpty = computed(() => {
    const state = this.store.state();
    const data = this.store.data();
    const page = this.view() === 'runs' ? data.results : data.history;
    return (state === 'error' || state === 'unauthorized' || state === 'provider-unavailable') && !page;
  });
  readonly scopeRejected = computed(() => this.store.rejectedScopes().includes(this.scope()));
  readonly scopePartial = computed(() => this.store.unavailableScopes().includes(this.scope()));
  readonly retrying = computed(() => this.store.busyAction() === `retry:${this.scope()}`);
  readonly loading = computed(() => {
    const data = this.store.data();
    const page = this.view() === 'runs' ? data.results : data.history;
    return this.store.state() === 'loading' && !page;
  });

  private readonly results = computed(() => this.store.data().results?.items ?? []);
  private readonly suites = computed(() => this.store.data().suites?.items ?? null);
  readonly setOptions = computed(() => checkSetOptions(this.results(), this.suites()));
  readonly groups = computed(() => checkRunGroups(this.results(), this.suites(), this.filter()));
  readonly runCount = computed(() => this.groups().reduce((sum, group) => sum + group.rows.length, 0));
  readonly setupRows = computed(() => setupChangeRows(this.store.data().history?.items ?? [], this.suites()));

  onFilter(event: Event): void { this.filter.set((event.target as HTMLSelectElement).value || null); }
  retryScope(): void { void this.store.retryScope(this.scope()); }
}
