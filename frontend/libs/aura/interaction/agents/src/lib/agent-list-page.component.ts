import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  ButtonComponent,
  ChipComponent,
  EmptyStateComponent,
  IconComponent,
  LoadMoreComponent,
  NoPermissionComponent,
  PageComponent,
  PageHeaderComponent,
  SkeletonComponent,
  STILL_LOADING_TEXT,
  StatePanelComponent,
  StatusMessageComponent,
  type AuraTab,
} from '@aura/shared/ui';
import { ASSISTANTS_HUB_DESCRIPTION, ASSISTANTS_HUB_TABS, ASSISTANTS_HUB_TITLE, PersonaStore } from '@aura/aura/interaction/personas';
import { AgentStore } from './agent-store';
import type { AgentProfile } from './agent-models';
import { AgentListCardComponent } from './agent-list-card.component';
import {
  AGENT_LIST_FILTERS,
  AGENT_LIST_PAGE_SIZE,
  agentListIssue,
  countAgents,
  currentRevision,
  filterAgents,
  filteredEmptyCopy,
  personalityName,
  type AgentListFilter,
} from './agent-list-state';
import { goToAssistantSignIn } from './assistant-sign-in';

type AgentListView = 'session' | 'forbidden' | 'loading' | 'error' | 'ready';

const SLOW_AFTER_MS = 8000;

/** /agents: All assistants (ASST-01, ASST-02, ASST-03, ASST-23 list part). */
@Component({
  selector: 'aura-agent-list-page',
  standalone: true,
  imports: [
    AgentListCardComponent, ButtonComponent, ChipComponent, EmptyStateComponent, IconComponent, LoadMoreComponent,
    NoPermissionComponent, PageComponent, PageHeaderComponent, RouterLink, SkeletonComponent, StatePanelComponent,
    StatusMessageComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-page>
      <aura-page-header [title]="hubTitle" [description]="hubDescription" [tabs]="view() === 'session' ? noTabs : hubTabs" tabsLabel="Assistants" activeTab="agents">
        @if (canCreate()) { <a auraButton variant="primary" icon="plus" routerLink="/agents/new">New assistant</a> }
      </aura-page-header>

      @switch (view()) {
        @case ('session') {
          <div class="state-wrap">
            <aura-state-panel layout="centered" border="solid" tone="info" icon="lock" mode="status" title="Your session ended" message="Sign in again to see your assistants. Nothing was changed.">
              <button auraButton type="button" variant="primary" size="sm" (click)="signIn()">Sign in again</button>
            </aura-state-panel>
            <p class="note">You'll come back to this page after signing in.</p>
          </div>
        }
        @case ('forbidden') {
          <aura-no-permission action="view assistants" message="Your account doesn't have access to assistants or personalities. Ask the owner if you need it.">
            <a auraButton variant="secondary" size="sm" routerLink="/today">Back to Today</a>
          </aura-no-permission>
        }
        @case ('loading') {
          <p class="sr-only" role="status" aria-live="polite">Loading assistants…@if (slow()) { <span> {{ stillLoading }}</span> }</p>
          <div class="cards" aria-busy="true">
            @for (item of skeletons; track item) { <aura-skeleton variant="card" /> }
          </div>
          @if (slow()) { <p class="note" aria-hidden="true">{{ stillLoading }}</p> }
        }
        @case ('error') {
          <aura-status-message tone="danger" live="assertive" title="Assistants couldn't load">
            <p class="banner-text">Nothing changed. Check your connection and try again.</p>
            <button auraButton type="button" variant="secondary" size="sm" icon="refresh" [busy]="store.loading()" (click)="retry()">Try again</button>
          </aura-status-message>
        }
        @case ('ready') {
          <div class="toolbar">
            <div class="chips" role="group" aria-label="Show assistants">
              @for (option of filters; track option.id) {
                <button auraChip [selected]="filter() === option.id" (click)="setFilter(option.id)">{{ option.label }} <span class="num">{{ counts()[option.id] }}</span></button>
              }
            </div>
            <p class="hint">Pick one in a new chat with the assistant picker.</p>
          </div>
          <p class="sr-only" aria-live="polite" aria-atomic="true">{{ resultText() }}</p>

          @if (filtered().length === 0 && filter() !== 'all') {
            <aura-empty-state icon="filter" [title]="emptyCopy().title" [message]="emptyCopy().message">
              <button auraButton type="button" variant="secondary" size="sm" (click)="setFilter('all')">Clear filter</button>
            </aura-empty-state>
          } @else {
            <div class="cards">
              @for (agent of visible(); track agent.id) {
                <aura-agent-list-card [agent]="agent" [personality]="personality(agent)" />
              }
              @if (canCreate() && filter() === 'all' && !hasMore()) {
                @if (firstRun()) {
                  <div class="aura-card hint-card">
                    <h2 class="hint-title">Make one for a job</h2>
                    <p class="hint-text">A Move-out helper, a Money check, a Garden planner. Each gets its own instructions, way of talking and memory.</p>
                    <a auraButton variant="secondary" size="sm" icon="plus" routerLink="/agents/new">New assistant</a>
                  </div>
                } @else {
                  <a class="add-card" routerLink="/agents/new">
                    <span class="tile"><aura-icon name="plus" [size]="18" /></span>
                    <span class="add-title">New assistant</span>
                    <span class="add-text">Name it, say what it's for, pick a personality. One page.</span>
                  </a>
                }
              }
            </div>
            @if (filtered().length > pageSize) {
              <aura-load-more [shown]="visible().length" [total]="filtered().length" [hasMore]="hasMore()" itemLabel="assistants" (loadMore)="showMore()" />
            }
          }
        }
      }
    </aura-page>
  `,
  styles: [`
    :host { display: block; }
    .cards { display: grid; gap: 16px; grid-template-columns: repeat(3, minmax(0, 1fr)); }
    @media (max-width: 1100px) { .cards { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
    @media (max-width: 760px) { .cards { grid-template-columns: minmax(0, 1fr); } }
    .toolbar { align-items: center; display: flex; flex-wrap: wrap; gap: 12px 16px; justify-content: space-between; }
    .chips { display: flex; flex-wrap: wrap; gap: 8px; }
    .num { font-variant-numeric: tabular-nums; }
    .hint, .note { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    .state-wrap { display: flex; flex-direction: column; gap: 8px; }
    .state-wrap .note { text-align: center; }
    .banner-text { margin: 0 0 8px; }
    .hint-card { display: flex; flex-direction: column; align-items: flex-start; gap: 8px; }
    .hint-title { color: var(--text); font: var(--text-card-title); margin: 0; }
    .hint-text { color: var(--text-muted); font: var(--text-meta); margin: 0 0 4px; }
    .add-card { align-items: center; border: 1px dashed var(--control-border); border-radius: var(--r-md); box-sizing: border-box; color: var(--text); display: flex; flex-direction: column; gap: 10px; justify-content: center; min-height: 200px; padding: 20px; text-align: center; text-decoration: none; transition: background-color .15s; }
    .add-card:hover { background: var(--surface-subtle); }
    .add-card:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
    .tile { align-items: center; background: var(--accent-subtle); border-radius: var(--r-sm); color: var(--accent-text); display: inline-flex; height: 36px; justify-content: center; width: 36px; }
    .add-title { font: var(--text-label); }
    .add-text { color: var(--text-muted); font: var(--text-meta); max-width: 32ch; }
    @media (prefers-reduced-motion: reduce) { .add-card { transition: none; } }
  `],
})
export class AgentListPageComponent {
  readonly store = inject(AgentStore);
  readonly personaStore = inject(PersonaStore);

  readonly hubTitle = ASSISTANTS_HUB_TITLE;
  readonly hubDescription = ASSISTANTS_HUB_DESCRIPTION;
  readonly hubTabs = ASSISTANTS_HUB_TABS;
  readonly noTabs: ReadonlyArray<AuraTab> = [];
  readonly filters = AGENT_LIST_FILTERS;
  readonly pageSize = AGENT_LIST_PAGE_SIZE;
  readonly skeletons = [0, 1, 2, 3, 4, 5];
  readonly stillLoading = STILL_LOADING_TEXT;

  readonly filter = signal<AgentListFilter>('all');
  readonly shown = signal(AGENT_LIST_PAGE_SIZE);
  readonly slow = signal(false);

  readonly issue = computed(() => agentListIssue(
    this.store.loadFailed(),
    this.store.errorStatus() ?? this.store.detailErrorStatus() ?? this.store.lastFailureStatus(),
  ));
  readonly view = computed<AgentListView>(() => {
    const issue = this.issue();
    if (issue === 'session' || issue === 'forbidden') return issue;
    if (this.store.loading() && this.store.agents().length === 0) return 'loading';
    if (issue === 'error') return 'error';
    return 'ready';
  });
  /** Hidden when the list failed: non-owners (403) and signed-out people can never create one. */
  readonly canCreate = computed(() => !this.store.loadFailed());
  readonly counts = computed(() => countAgents(this.store.agents()));
  readonly filtered = computed(() => filterAgents(this.store.agents(), this.filter()));
  readonly visible = computed(() => this.filtered().slice(0, this.shown()));
  readonly hasMore = computed(() => this.filtered().length > this.visible().length);
  /** Only Aura exists. Never for an empty list (that is a session reset still reloading). */
  readonly firstRun = computed(() => this.counts().all === 1);
  readonly emptyCopy = computed(() => filteredEmptyCopy(this.filter()));
  readonly resultText = computed(() => {
    const total = this.filtered().length;
    return `${total} ${total === 1 ? 'assistant' : 'assistants'} shown`;
  });

  constructor() {
    // The page opens on an empty list after an app-wide session reset (agents=[], not loading,
    // not failed): reload it, on open and after every later reset.
    effect(() => {
      this.store.resetEpoch();
      untracked(() => {
        if (!this.store.loading() && !this.store.loadFailed() && this.store.agents().length === 0) void this.store.load();
      });
    });
    let timer: ReturnType<typeof setTimeout> | null = null;
    effect(() => {
      const loading = this.view() === 'loading';
      if (timer !== null) { clearTimeout(timer); timer = null; }
      if (!loading) { this.slow.set(false); return; }
      timer = setTimeout(() => { timer = null; this.slow.set(true); }, SLOW_AFTER_MS);
    });
    inject(DestroyRef).onDestroy(() => { if (timer !== null) clearTimeout(timer); });
  }

  setFilter(filter: AgentListFilter): void {
    this.filter.set(filter);
    this.shown.set(AGENT_LIST_PAGE_SIZE);
  }

  showMore(): void { this.shown.update((count) => count + AGENT_LIST_PAGE_SIZE); }

  retry(): void { void this.store.load(); }

  personality(agent: AgentProfile): string | null {
    return personalityName(currentRevision(agent)?.personaRevisionId, {
      loading: this.personaStore.loading(),
      loadFailed: this.personaStore.loadFailed(),
      personas: this.personaStore.personas(),
    });
  }

  signIn(): void { goToAssistantSignIn(); }
}
