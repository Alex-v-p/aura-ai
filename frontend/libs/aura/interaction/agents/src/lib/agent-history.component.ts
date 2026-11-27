import {
  ChangeDetectionStrategy, Component, ElementRef, EventEmitter, Injector, Input, Output, ViewChild, afterNextRender, computed, inject, linkedSignal, signal,
} from '@angular/core';
import {
  AuraPreferencesService, ButtonComponent, ErrorStateComponent, LoadMoreComponent, LoadingStateComponent, PillComponent, TruncateComponent,
} from '@aura/shared/ui';
import type { AgentProfile, AgentRevision } from './agent-models';
import { AgentHistoryCompareComponent } from './agent-history-compare.component';
import { describeChanges, formatVersionDate, sortRevisions } from './agent-history-summary';

export const HISTORY_PAGE_SIZE = 50;

interface VersionRow {
  readonly revision: AgentRevision;
  readonly date: string;
  readonly changes: string;
  readonly current: boolean;
}

/**
 * Assistant › History (ASST-20) with Compare two versions (ASST-21), shown on /agents/:id#versions.
 * Read-only: every save keeps a version. The page owns loading the assistant; pass `loading` /
 * `error` (and handle `retry`) to show those states in place of the list.
 */
@Component({
  selector: 'aura-agent-history',
  standalone: true,
  imports: [AgentHistoryCompareComponent, ButtonComponent, ErrorStateComponent, LoadMoreComponent, LoadingStateComponent, PillComponent, TruncateComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="wrap">
      @if (comparing() && !isLoading() && !errorText() && versions().length > 1) {
        <aura-agent-history-compare [revisions]="sorted()" [currentRevisionId]="agentValue()?.currentRevisionId ?? ''"
          [fromId]="compareFrom()" (fromIdChange)="compareFrom.set($event)" [toId]="compareTo()" (toIdChange)="compareTo.set($event)" (closed)="closeCompare()" />
      }

      <section class="history" aria-labelledby="history-heading">
        <div class="head">
          <div>
            <h2 id="history-heading" tabindex="-1" #historyHeading>History</h2>
            <p class="lede">Every save keeps a version. Old versions stay read-only.</p>
          </div>
          @if (!isLoading() && !errorText() && versions().length > 1) {
            <button auraButton type="button" size="sm" (click)="openCompare(null, $event)">Compare versions</button>
          }
        </div>

        <!-- The loading indicator's live text stays outside the busy region. -->
        @if (isLoading()) { <aura-loading-state label="Loading versions…" skeleton="row" [count]="3" /> }
        <div class="rows" [attr.aria-busy]="isLoading() ? 'true' : null">
        @if (isLoading()) {
          <!-- Rows come back when loading ends. -->
        } @else if (errorText()) {
          <aura-error-state compact [headingLevel]="3" title="Couldn't load history."
            [message]="errorText() ?? ''" (retry)="retry.emit()" />
        } @else if (agentValue()) {
          <ol class="versions" aria-labelledby="history-heading">
            @for (row of visible(); track row.revision.revisionId) {
              <li class="vrow">
                <div class="top">
                  <h3 class="vtitle">Version {{ row.revision.revision }}</h3>
                  @if (row.current) { <aura-pill tone="accent" [dot]="false">Current</aura-pill> }
                  <time class="meta" [attr.datetime]="row.revision.createdAt">{{ row.date }}</time>
                  <span class="grow"></span>
                  @if (!row.current && hasCurrent()) {
                    <button auraButton type="button" size="sm" [attr.aria-label]="'Compare with current, version ' + row.revision.revision"
                      (click)="openCompare(row.revision.revisionId, $event)">Compare with current</button>
                  }
                </div>
                @if (row.revision.purpose.trim()) { <aura-truncate class="purpose" [text]="row.revision.purpose" [lines]="2" /> }
                <p class="meta">{{ row.changes }}</p>
                <details class="tech" [open]="isTechOpen(row.revision.revisionId)" (toggle)="onTechToggle(row.revision.revisionId, $event)">
                  <summary>Technical details</summary>
                  <dl>
                    <div><dt>Version id</dt><dd>{{ row.revision.revisionId }}</dd></div>
                    <div><dt>Prompt bundle</dt><dd>{{ row.revision.promptBundleRevisionId }}</dd></div>
                    <div><dt>Memory policy</dt><dd>{{ row.revision.memoryPolicyRevisionId || 'Default' }}</dd></div>
                    <div><dt>Tools policy</dt><dd>{{ row.revision.toolPolicyRevisionId || 'Default' }}</dd></div>
                    <div><dt>Model policy</dt><dd>{{ row.revision.modelPolicyRevisionId }}</dd></div>
                    <div><dt>Personality version</dt><dd>{{ row.revision.personaRevisionId }}</dd></div>
                  </dl>
                </details>
              </li>
            }
          </ol>
          @if (versions().length === 1) {
            <p class="lede">Only one version so far. Each Save adds one here.</p>
          } @else if (versions().length > 1) {
            <aura-load-more [shown]="visible().length" [total]="versions().length" [hasMore]="visible().length < versions().length"
              itemLabel="versions" (loadMore)="loadMore()" />
          }
        }
        </div>
      </section>
    </div>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .wrap { display: flex; flex-direction: column; gap: var(--space-6); }
    .history { background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-lg); display: flex; flex-direction: column; gap: var(--space-2); padding: var(--space-6); }
    .head { align-items: flex-start; display: flex; flex-wrap: wrap; gap: var(--space-3) var(--space-4); justify-content: space-between; margin-bottom: var(--space-2); }
    h2 { font: var(--text-section); margin: 0; }
    h2:focus { outline: none; }
    h2:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
    .lede, .meta { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    .lede { margin-top: var(--space-1); }
    .versions { list-style: none; margin: 0; padding: 0; }
    .vrow { border-top: 1px solid var(--border); display: flex; flex-direction: column; gap: 6px; padding: var(--space-3) 0; }
    .vrow:first-child { border-top: 0; padding-top: 0; }
    .top { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-2); min-height: var(--control-height-sm); }
    .vtitle { font: var(--text-label); margin: 0; }
    .grow { flex: 1 1 auto; }
    .purpose { font: var(--text-label); font-weight: 400; }
    .tech summary { border-radius: var(--r-sm); color: var(--text-muted); cursor: pointer; display: inline-flex; font: var(--text-meta); font-weight: 600; min-height: 24px; align-items: center; }
    .tech summary:hover { color: var(--text); }
    .tech dl { display: grid; gap: 2px var(--space-4); grid-template-columns: max-content minmax(0, 1fr); margin: var(--space-2) 0 0; }
    .tech dl div { display: contents; }
    .tech dt { color: var(--text-muted); font: var(--text-meta); }
    .tech dd { font-family: var(--font-mono); font-size: .8125rem; margin: 0; overflow-wrap: anywhere; }
    @media (max-width: 760px) {
      .history { padding: var(--space-4); }
      .tech dl { grid-template-columns: minmax(0, 1fr); }
      .tech dd { margin-bottom: var(--space-1); }
    }
  `],
})
export class AgentHistoryComponent {
  private readonly preferences = inject(AuraPreferencesService);
  private readonly injector = inject(Injector);

  readonly agentValue = signal<AgentProfile | null>(null);
  readonly isLoading = signal(false);
  readonly errorText = signal<string | null>(null);
  private readonly names = signal<Readonly<Record<string, string>>>({});

  @Input() set agent(value: AgentProfile | null | undefined) { this.agentValue.set(value ?? null); }
  get agent(): AgentProfile | null { return this.agentValue(); }
  /** The page is (re)loading the assistant: rows become a skeleton, the heading stays. */
  @Input() set loading(value: boolean | null | undefined) { this.isLoading.set(!!value); }
  get loading(): boolean { return this.isLoading(); }
  /** Plain-language load error, shown inline with Try again (emits `retry`). */
  @Input() set error(value: string | null | undefined) { this.errorText.set(value || null); }
  get error(): string | null { return this.errorText(); }
  /** Optional personality names by personality version id, for "personality (was Friendly coach)". */
  @Input() set personaNames(value: Readonly<Record<string, string>> | null | undefined) { this.names.set(value ?? {}); }
  get personaNames(): Readonly<Record<string, string>> { return this.names(); }
  @Output() readonly retry = new EventEmitter<void>();

  readonly showTechnical = computed(() => this.preferences.showTechnicalDetails());
  readonly sorted = computed(() => sortRevisions(this.agentValue()?.revisions ?? []));
  readonly hasCurrent = computed(() => this.sorted().some((revision) => revision.revisionId === this.agentValue()?.currentRevisionId));

  readonly versions = computed<ReadonlyArray<VersionRow>>(() => {
    const sorted = this.sorted();
    const currentId = this.agentValue()?.currentRevisionId;
    const names = this.names();
    return sorted.map((revision, index) => ({
      revision,
      date: formatVersionDate(revision.createdAt),
      changes: describeChanges(sorted[index + 1], revision, (id) => names[id]),
      current: revision.revisionId === currentId,
    }));
  });

  /** Reset paging and Compare when a different assistant is shown. */
  private readonly agentId = computed(() => this.agentValue()?.id ?? '');
  readonly shown = linkedSignal({ source: this.agentId, computation: () => HISTORY_PAGE_SIZE });
  readonly comparing = linkedSignal({ source: this.agentId, computation: () => false });
  readonly compareFrom = signal('');
  readonly compareTo = signal('');
  readonly visible = computed(() => this.versions().slice(0, this.shown()));

  @ViewChild('historyHeading') private historyHeading?: ElementRef<HTMLElement>;
  @ViewChild(AgentHistoryCompareComponent) private comparePanel?: AgentHistoryCompareComponent;
  private opener: HTMLElement | null = null;

  /** Per-row disclosure state, synced from the user's own toggles so a re-render never closes one. */
  private readonly techOpen = signal<Readonly<Record<string, boolean>>>({});

  isTechOpen(revisionId: string): boolean {
    return this.techOpen()[revisionId] ?? this.showTechnical();
  }

  onTechToggle(revisionId: string, event: Event): void {
    const open = (event.target as HTMLDetailsElement).open;
    if (this.isTechOpen(revisionId) !== open) this.techOpen.update((state) => ({ ...state, [revisionId]: open }));
  }

  loadMore(): void {
    this.shown.update((count) => count + HISTORY_PAGE_SIZE);
  }

  /** `revisionId` null opens with nothing picked on the left; otherwise that version vs current. */
  openCompare(revisionId: string | null, event?: Event): void {
    this.opener = event?.currentTarget instanceof HTMLElement ? event.currentTarget : null;
    const alreadyOpen = this.comparing();
    this.compareFrom.set(revisionId ?? '');
    this.compareTo.set(this.agentValue()?.currentRevisionId ?? '');
    this.comparing.set(true);
    // A new panel focuses its own heading; an open one is moved to so the change is not missed.
    if (alreadyOpen) afterNextRender(() => this.comparePanel?.focusHeading(), { injector: this.injector });
  }

  closeCompare(): void {
    this.comparing.set(false);
    const opener = this.opener;
    this.opener = null;
    afterNextRender(() => {
      if (opener?.isConnected) opener.focus();
      else this.historyHeading?.nativeElement.focus();
    }, { injector: this.injector });
  }
}
