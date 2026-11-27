import { ChangeDetectionStrategy, Component, DestroyRef, ViewChild, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink, type ParamMap } from '@angular/router';
import type { MemoryDetail, MemoryScope, MemorySummary } from '@aura/aura-api-client';
import { AgentStore } from '@aura/aura/interaction/agents';
import { ASSISTANTS_HUB_DESCRIPTION, ASSISTANTS_HUB_TABS, ASSISTANTS_HUB_TITLE } from '@aura/aura/interaction/personas';
import {
  AuraToastService, ButtonComponent, DrawerComponent, EmptyStateComponent, ErrorStateComponent, IconComponent, LoadingStateComponent,
  NoPermissionComponent, PageComponent, PageHeaderComponent, StatePanelComponent, StatusMessageComponent,
} from '@aura/shared/ui';
import { MemoryAddDialogComponent } from './memory-add-dialog.component';
import { MemoryDetailComponent } from './memory-detail.component';
import type { MemoryDetailAction } from './memory-detail-words';
import { memoryCurrentReturnPath, memorySignInUrl } from './memory-sign-in';
import type { MemoryFilters } from './memory-models';
import { MemorySavedActions } from './memory-saved-actions';
import { MemorySavedBulkService, type SavedBulkAction } from './memory-saved-bulk';
import { MemorySavedBulkBarComponent, MemorySavedBulkOutcomeComponent } from './memory-saved-bulk-bar.component';
import {
  defaultSavedFilters, hasSavedFilters, memoryToastText, savedFiltersFromQuery, savedListQuery, savedQueryChanged, type MemoryRowAction, type MemoryStatusChoice,
} from './memory-saved-filters';
import { MemorySavedForgetDialogComponent } from './memory-saved-forget-dialog.component';
import { MemorySavedListComponent } from './memory-saved-list.component';
import { MemorySavedSubnavComponent } from './memory-saved-subnav.component';
import { MemorySavedToolbarComponent } from './memory-saved-toolbar.component';
import { MemoryStore } from './memory-store';

/** Actions handed to the detail; Pin from a row is done on the list itself. */
const detailActions: ReadonlyArray<MemoryDetailAction> = ['correct', 'disable', 'reactivate', 'archive', 'link', 'delete'];
/** More filters stays open while a memory is opened and closed (the page is recreated per route). */
let rememberedPanelOpen = false;
const SEARCH_DEBOUNCE_MS = 300;

/**
 * Assistants › Memory › Saved (/memory and /memory/:id). The list with search, Status and
 * More filters, Pinned memories first, and checkboxes for Pin / Turn off / Forget on several at once;
 * /memory/:id opens the memory in a drawer (full page on phones). Deep links keep working:
 * `?scopeType=&agentProfileId=` pick the detail scope, `?action=` opens a detail action.
 */
@Component({
  selector: 'aura-memory-page',
  standalone: true,
  imports: [
    ButtonComponent, DrawerComponent, EmptyStateComponent, ErrorStateComponent, IconComponent, LoadingStateComponent, MemoryAddDialogComponent,
    MemoryDetailComponent, MemorySavedBulkBarComponent, MemorySavedBulkOutcomeComponent, MemorySavedForgetDialogComponent, MemorySavedListComponent,
    MemorySavedSubnavComponent, MemorySavedToolbarComponent, NoPermissionComponent, PageComponent, PageHeaderComponent, RouterLink, StatePanelComponent,
    StatusMessageComponent,
  ],
  providers: [MemorySavedActions, MemorySavedBulkService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-page>
      <aura-page-header [title]="hubTitle" [description]="hubDescription" [tabs]="hubTabs" activeTab="memory" tabsLabel="Assistants">
        @if (!signedOut() && !forbidden()) { <button auraButton type="button" variant="primary" icon="plus" (click)="openAdd()">Add memory</button> }
      </aura-page-header>
      <aura-memory-saved-subnav active="saved" [reviewCount]="signedOut() ? null : actions.reviewCount()" [reviewCountMore]="actions.reviewCountMore()" [reviewCountUnavailable]="!signedOut() && actions.reviewCountFailed()" />

      @if (signedOut()) {
        <aura-state-panel layout="centered" border="solid" icon="lock" mode="alert" title="Your session ended" message="Sign in again to see your memory. Nothing was changed.">
          <a auraButton variant="primary" [href]="signInHref()">Sign in again</a>
          <p class="note">You'll come back to this page after signing in.</p>
        </aura-state-panel>
      } @else if (forbidden()) {
        <aura-no-permission action="see these memories" />
      } @else {
        @if (firstUse()) {
          <section class="aura-card first-use" aria-labelledby="memory-first-use-heading">
            <span class="tile"><aura-icon name="sparkles" [size]="20" /></span>
            <div class="first-copy">
              <h2 id="memory-first-use-heading">Let Aura remember what matters</h2>
              <p>Turn on memory and Aura picks up useful things from your chats, like your budget or who's in your household. You see everything it keeps, and you can correct or delete any of it.</p>
              <div class="first-actions">
                <a auraButton variant="primary" routerLink="/memory/settings">Turn on memory</a>
                <button auraButton type="button" icon="plus" (click)="openAdd()">Add one yourself</button>
              </div>
            </div>
          </section>
        } @else if (setupMissing() && total() > 0) {
          <aura-status-message tone="info" icon="info">Automatic memory is off. Aura only keeps what you add yourself. <a routerLink="/memory/settings">Turn on memory</a></aura-status-message>
        }

        <aura-memory-saved-toolbar [filters]="store.filters()" [assistants]="assistantOptions()" [panelOpen]="panelOpen()" [agentName]="agentName"
          (searchChange)="onSearch($event)" (statusChange)="setStatus($event)" (filtersChange)="apply($event)" (panelToggle)="panelOpen.set(!panelOpen())" (clear)="clearFilters()" />

        <p class="count" aria-live="polite" aria-atomic="true">{{ statusLine() }}</p>
        <section class="results" aria-label="Saved memories">
          <!-- Outside the list branches so the result still shows when the list ends up empty. -->
          <aura-memory-saved-bulk-outcome [outcome]="bulk.outcome()" [disabled]="bulk.running()" (retry)="retryFailed()" (dismiss)="bulk.dismissOutcome()" />
          @if (listError()) {
            <aura-error-state title="We couldn't load your memories" [message]="store.filters().q ? 'Your search is kept. Nothing was changed.' : 'Nothing was changed or deleted. Check that Aura is running, then try again.'" (retry)="reload()" />
          } @else if (store.loading() && total() === 0) {
            <aura-loading-state label="Loading memories" skeleton="row" [count]="5" />
          } @else if (total() === 0) {
            @if (filtered()) {
              <aura-empty-state icon="search" title="No memories match these filters" message="Try another word, or clear the filters to see everything." [filtered]="true" (clearFilters)="clearFilters()" />
            } @else {
              <aura-empty-state icon="brain" title="Aura hasn't saved anything yet" message="When you tell Aura something worth keeping, it shows up here. You can also add one yourself.">
                @if (!firstUse()) { <button auraButton type="button" variant="primary" icon="plus" (click)="openAdd()">Add memory</button> }
              </aura-empty-state>
            }
          } @else {
            <aura-memory-saved-bulk-bar [count]="selectedItems().length" [allPinned]="allSelectedPinned()" [progress]="bulk.progress()" [stopping]="bulk.stopping()" [disabled]="bulk.running()"
              (pin)="runSelected('pin')" (unpin)="runSelected('unpin')" (turnOff)="runSelected('disable')" (forget)="askForget()" (clear)="bulk.clear()" (stop)="bulk.stop()" />
            <aura-memory-saved-list [pinned]="pinnedItems()" [items]="items()" [selection]="bulk.selection()" [disabled]="bulk.running()" [hasMore]="store.hasMore()"
              [pinnedHasMore]="store.pinnedHasMore()" [loading]="store.loading()" [pinnedLoading]="store.pinnedLoadingMore()" [loadMoreError]="loadMoreError()" [selectedId]="selectedId()" [pinning]="actions.pinning()"
              [openQuery]="rowQuery" [agentName]="rowAgent" (rowAction)="onRowAction($event.memory, $event.action)" (toggled)="bulk.toggle($event.id, $event.on)"
              (toggleAll)="toggleAllShown($event)" (loadMore)="loadMore()" (loadMorePinned)="loadMorePinned()" />
          }
        </section>
        <aura-memory-saved-forget-dialog [open]="forgetOpen()" [count]="selectedItems().length" (cancelled)="forgetOpen.set(false)" (turnOffInstead)="turnOffInstead()" (confirm)="confirmForget()" />
      }

      <aura-drawer [open]="drawerOpen()" title="Memory" width="440px" headingId="memory-detail-heading" (closed)="closeDetail()">
        @if (drawerOpen() && selectedId(); as id) {
          @if (listReady()) {
            <aura-memory-detail [memoryId]="id" [scope]="detailScope()" [action]="detailAction()" (closed)="closeDetail()" (changed)="reload()" (navigate)="onDetailNavigate($event)" />
          } @else {
            <aura-loading-state label="Loading memory" skeleton="text" [count]="3" />
          }
        }
      </aura-drawer>
      <aura-memory-add-dialog [open]="addOpen()" (closed)="addOpen.set(false)" (created)="onCreated($event)" />
    </aura-page>
  `,
  styles: [`
    :host { display: block; }
    .first-use { align-items: flex-start; display: flex; gap: 16px; }
    .tile { align-items: center; background: var(--accent-subtle); border-radius: var(--r-sm); color: var(--accent-text); display: inline-flex; flex: 0 0 auto; height: 40px; justify-content: center; width: 40px; }
    .first-copy { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
    .first-copy h2 { font: var(--text-card-title); margin: 0; }
    .first-copy p { color: var(--text-muted); margin: 0; max-width: 65ch; }
    .first-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 4px; }
    .results { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
    .count { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    .note { color: var(--text-muted); font: var(--text-meta); margin: 0; width: 100%; }
    @media (max-width: 760px) { .first-use { flex-direction: column; } }
  `],
})
export class MemoryPageComponent {
  readonly store = inject(MemoryStore);
  readonly actions = inject(MemorySavedActions);
  readonly bulk = inject(MemorySavedBulkService);
  private readonly agents = inject(AgentStore);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly toast = inject(AuraToastService);
  readonly hubTitle = ASSISTANTS_HUB_TITLE;
  readonly hubDescription = ASSISTANTS_HUB_DESCRIPTION;
  readonly hubTabs = ASSISTANTS_HUB_TABS;

  private readonly params = toSignal(this.route.paramMap, { initialValue: this.route.snapshot.paramMap });
  private readonly query = toSignal(this.route.queryParamMap, { initialValue: this.route.snapshot.queryParamMap });
  readonly selectedId = computed(() => this.params().get('id'));
  /** `?action=` is taken once and removed from the URL, so a reload or Back doesn't repeat it. */
  private readonly pendingAction = signal<{ readonly id: string; readonly action: MemoryDetailAction } | null>(null);
  readonly detailAction = computed<MemoryDetailAction | null>(() => { const pending = this.pendingAction(); return pending && pending.id === this.selectedId() ? pending.action : null; });
  /** The detail mounts after the first list load, so it can use the row's scope and never races the list. */
  readonly listReady = signal(false);
  readonly detailScope = computed<MemoryScope | undefined>(() => {
    const id = this.selectedId();
    return scopeFromQuery(this.query()) ?? this.shownItems().find((item) => item.id === id)?.scope;
  });

  /** Pinned memories (filled when no Pinned filter is on); `items` then holds only the others. */
  readonly pinnedItems = computed(() => this.store.pinnedMemories().items);
  readonly items = computed(() => this.store.memories().items);
  readonly shownItems = computed(() => [...this.pinnedItems(), ...this.items()]);
  readonly total = computed(() => this.shownItems().length);
  readonly selectedItems = computed(() => { const chosen = this.bulk.selection(); return this.shownItems().filter((item) => chosen.has(item.id)); });
  /** Unpin replaces Pin when every selected memory is pinned. */
  readonly allSelectedPinned = computed(() => { const chosen = this.selectedItems(); return chosen.length > 0 && chosen.every((item) => item.pinned); });
  readonly forgetOpen = signal(false);
  readonly panelOpen = signal(rememberedPanelOpen);
  readonly addOpen = signal(false);
  readonly listError = signal(false);
  /** Which list's Load more failed. */
  readonly loadMoreError = signal<'pinned' | 'other' | null>(null);
  readonly signedOut = signal(false);
  readonly forbidden = signal(false);
  readonly setupMissing = computed(() => this.store.modelConfigurationMissing());
  readonly filtered = computed(() => hasSavedFilters(this.store.filters()));
  readonly firstUse = computed(() => this.setupMissing() && !this.store.loading() && !this.listError() && this.total() === 0 && !this.filtered());
  /** The drawer stays open when the session ends during an action, so the detail can say the change wasn't saved. */
  readonly drawerOpen = computed(() => this.selectedId() !== null && !this.forbidden());
  readonly assistantOptions = computed(() => {
    const selected = this.store.filters().agentProfileId;
    return this.agents.agents().filter((agent) => agent.status === 'active' || agent.id === selected).map((agent) => ({ id: agent.id, name: agent.displayName }));
  });
  readonly countText = computed(() => {
    if (this.store.hasMore() || this.store.pinnedHasMore()) return '';
    const pinned = this.pinnedItems().length;
    const other = this.items().length;
    const q = this.store.filters().q;
    if (pinned > 0 && other > 0) return `${pinned} pinned · ${other} other ${other === 1 ? 'memory' : 'memories'}${q ? ` for "${q}"` : ''}`;
    const count = pinned + other;
    const noun = count === 1 ? 'memory' : 'memories';
    if (q) return `${count} ${noun} ${count === 1 ? 'matches' : 'match'} "${q}"`;
    return this.filtered() ? `${count} ${noun} ${count === 1 ? 'matches' : 'match'}` : `${count} ${noun}`;
  });
  readonly statusLine = computed(() => (this.listError() || this.total() === 0 ? '' : this.countText()));
  readonly agentName = (id: string): string | null => this.agents.agents().find((agent) => agent.id === id)?.displayName ?? null;
  readonly rowQuery = (memory: MemorySummary): Record<string, string> => this.openQuery(memory);
  readonly rowAgent = (memory: MemorySummary): string | null => this.rowAgentName(memory);
  @ViewChild(MemorySavedBulkBarComponent) private bar?: MemorySavedBulkBarComponent;
  @ViewChild(MemorySavedBulkOutcomeComponent) private outcomeBanner?: MemorySavedBulkOutcomeComponent;

  private searchTimer: ReturnType<typeof setTimeout> | null = null;
  private loadGeneration = 0;
  /** List requests in flight; a 403 is a page-level "no permission" only when the list itself was refused. */
  private listInFlight = 0;
  private readonly focusMemoryId: string | null;

  constructor() {
    const state = this.router.getCurrentNavigation()?.extras.state as { readonly focusMemory?: unknown } | undefined;
    this.focusMemoryId = typeof state?.focusMemory === 'string' ? state.focusMemory : null;
    const startEpoch = this.store.resetEpoch();
    effect(() => {
      const epoch = this.store.resetEpoch();
      if (epoch === startEpoch) return;
      untracked(() => this.onSessionReset());
    });
    // Back on the list: drop the previous route-owned detail so it never shows stale.
    if (this.selectedId() === null) this.store.clearDetail();
    effect(() => { rememberedPanelOpen = this.panelOpen(); });
    // An action belongs to the memory it was opened for: drop it once another memory is shown,
    // so coming back (Back, a link) never repeats it.
    effect(() => {
      const id = this.selectedId();
      untracked(() => { const pending = this.pendingAction(); if (pending && pending.id !== id) this.pendingAction.set(null); });
    });
    void this.reload(savedFiltersFromQuery(this.store.filters(), this.route.snapshot.queryParamMap)).then(() => { this.listReady.set(true); this.restoreRowFocus(); });
    void this.store.loadConfigurationStatus();
    void this.actions.loadReviewCount();
    // Back/forward or a link that changes the list query (search, status, pinned) reloads the list.
    this.route.queryParamMap.subscribe((params) => {
      const next = savedFiltersFromQuery(this.store.filters(), params);
      if (savedQueryChanged(next, this.store.filters())) { this.bulk.clear(); void this.reload(next); }
      this.takeAction(params);
    });
    inject(DestroyRef).onDestroy(() => { if (this.searchTimer) clearTimeout(this.searchTimer); });
  }

  /** Loads the first page; a failed load keeps the filters and shows the error with Try again. */
  async reload(filters: MemoryFilters = this.store.filters()): Promise<void> {
    if (this.signedOut() || this.forbidden()) return;
    const generation = ++this.loadGeneration;
    const before = this.store.memories();
    const epoch = this.store.resetEpoch();
    this.listError.set(false);
    this.loadMoreError.set(null);
    this.listInFlight += 1;
    try { await this.store.load(filters); } finally { this.listInFlight -= 1; }
    // Read right after the list call: the detail only mounts once the first list load is done.
    const status = this.store.lastErrorStatus();
    if (this.store.resetEpoch() !== epoch) {
      // The session was reset while loading: show why, or load again for the new session.
      if (!this.markRefused(status) && generation === this.loadGeneration) void this.reload(savedFiltersFromQuery(this.store.filters(), this.route.snapshot.queryParamMap));
      return;
    }
    if (generation !== this.loadGeneration) return;
    // Other memory calls can clear lastErrorStatus meanwhile, so the store notice also counts.
    this.listError.set(this.store.memories() === before && (status !== null || this.store.notice() !== null));
  }

  async loadMore(): Promise<void> {
    const before = this.store.memories();
    const epoch = this.store.resetEpoch();
    this.loadMoreError.set(null);
    this.listInFlight += 1;
    try { await this.store.loadMore(); } finally { this.listInFlight -= 1; }
    const status = this.store.lastErrorStatus();
    if (this.store.resetEpoch() !== epoch && this.markRefused(status)) return;
    this.loadMoreError.set(this.store.memories() === before && (status !== null || this.store.notice() !== null) ? 'other' : null);
  }

  async loadMorePinned(): Promise<void> {
    const before = this.store.pinnedMemories();
    const epoch = this.store.resetEpoch();
    this.loadMoreError.set(null);
    this.listInFlight += 1;
    try { await this.store.loadMorePinned(); } finally { this.listInFlight -= 1; }
    const status = this.store.lastErrorStatus();
    if (this.store.resetEpoch() !== epoch && this.markRefused(status)) return;
    this.loadMoreError.set(this.store.pinnedMemories() === before && (status !== null || this.store.notice() !== null) ? 'pinned' : null);
  }

  onSearch(text: string): void {
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => { this.searchTimer = null; this.apply({ ...this.store.filters(), q: text }); }, SEARCH_DEBOUNCE_MS);
  }

  setStatus(choice: MemoryStatusChoice): void { this.apply({ ...this.store.filters(), status: choice === 'all' ? undefined : choice }); }

  clearFilters(): void { if (this.searchTimer) clearTimeout(this.searchTimer); this.apply(defaultSavedFilters()); }

  /** Reloads with new filters (dropping the selection) and keeps search and status in the list URL. */
  apply(filters: MemoryFilters): void {
    this.bulk.clear();
    void this.reload(filters);
    if (this.selectedId() === null) void this.router.navigate([], { relativeTo: this.route, queryParams: savedListQuery(this.store.filters()), replaceUrl: true });
  }

  openQuery(memory: Pick<MemorySummary, 'scope'>, action?: MemoryDetailAction): Record<string, string> {
    return { ...scopeQuery(memory.scope), ...savedListQuery(this.store.filters()), ...(action ? { action } : {}) };
  }

  rowAgentName(memory: MemorySummary): string | null { return memory.scope.type === 'agent' ? this.agentName(memory.scope.agentProfileId) : null; }

  onRowAction(memory: MemorySummary, action: MemoryRowAction): void {
    if (action === 'pin' || action === 'unpin') { if (!this.bulk.running()) void this.pin(memory, action === 'pin', true); return; }
    void this.router.navigate(['/memory', memory.id], { queryParams: this.openQuery(memory, action) });
  }

  /** Pin/Unpin from the row menu with a toast and Undo (MEM-10). */
  async pin(memory: Pick<MemorySummary, 'id' | 'scope' | 'version' | 'currentRevision'>, pinned: boolean, undoable: boolean): Promise<void> {
    const result = await this.actions.setPinned(memory, pinned);
    const label = `"${memoryToastText(memory.currentRevision.content)}"`;
    if (result.ok) {
      void this.reload();
      const message = `${pinned ? 'Pinned' : 'Unpinned'} ${label}.`;
      if (undoable) this.toast.undo(message, () => void this.pin(result.memory, !pinned, false));
      else this.toast.show({ message, tone: 'success' });
      return;
    }
    if (result.busy) return;
    if (result.status === 401) {
      this.toast.show({ message: "You were signed out, so your change wasn't saved. Sign in again, then try once more.", tone: 'danger' });
      this.store.reportAuthFailure({ status: 401 });
      return;
    }
    if (result.status === 403) { this.toast.show({ message: `You don't have permission to ${pinned ? 'pin' : 'unpin'} this memory.`, tone: 'danger' }); return; }
    if (result.status === 409) { this.toast.show({ message: 'This memory changed somewhere else. The list is up to date now; try again.', tone: 'danger' }); void this.reload(); return; }
    this.toast.show({ message: `We couldn't ${pinned ? 'pin' : 'unpin'} ${label}. Nothing was changed.`, tone: 'danger' });
  }

  toggleAllShown(on: boolean): void { this.bulk.setMany(this.shownItems().map((item) => item.id), on); }
  runSelected(action: SavedBulkAction): void { if (!this.bulk.running()) void this.runBulk(this.selectedItems(), action); }
  askForget(): void { if (!this.bulk.running() && this.selectedItems().length > 0) this.forgetOpen.set(true); }
  confirmForget(): void { this.forgetOpen.set(false); this.runSelected('forget'); }
  turnOffInstead(): void { this.forgetOpen.set(false); this.runSelected('disable'); }

  /** Retries the failed memories with fresh versions, even when they are no longer in the loaded list. */
  async retryFailed(): Promise<void> {
    const outcome = this.bulk.outcome();
    if (!outcome || this.bulk.running()) return;
    void this.runBulk(await this.bulk.failedForRetry(), outcome.action);
  }

  openAdd(): void { this.addOpen.set(true); }

  onCreated(created: { readonly id: string; readonly scope: MemoryScope }): void {
    this.addOpen.set(false);
    void this.actions.loadReviewCount();
    this.openMemory(created);
  }

  /** A linked memory from the detail: same scope as the open one unless the detail says otherwise. */
  onDetailNavigate(target: string | { readonly id: string; readonly scope?: MemoryScope | null }): void {
    const id = typeof target === 'string' ? target : target.id;
    const scope = (typeof target === 'string' ? null : target.scope) ?? this.detailScope();
    this.openMemory({ id, scope });
  }

  /** Opens a memory in the drawer (after Add, or a linked memory from the detail). */
  openMemory(target: { readonly id: string; readonly scope?: MemoryScope | null }): void {
    void this.router.navigate(['/memory', target.id], { queryParams: { ...scopeQuery(target.scope ?? undefined), ...savedListQuery(this.store.filters()) } });
  }

  /** Closing returns to /memory with the list filters and puts focus back on the row. */
  closeDetail(): void {
    const id = this.selectedId();
    void this.router.navigate(['/memory'], { queryParams: savedListQuery(this.store.filters()), state: id ? { focusMemory: id } : undefined });
  }

  /** Login link that brings you back to this page (path and query) afterwards. */
  signInHref(): string { return memorySignInUrl(memoryCurrentReturnPath()); }

  private onSessionReset(): void {
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.panelOpen.set(false);
    rememberedPanelOpen = false;
    this.addOpen.set(false);
    this.listError.set(false);
    this.loadMoreError.set(null);
    this.forgetOpen.set(false);
    this.actions.clear();
    this.bulk.reset();
    if (this.forbidden() || this.signedOut()) return;
    if (this.store.lastErrorStatus() === 401) { this.signedOut.set(true); return; }
    // A refused list load is handled where it was made (reload / loadMore).
    if (this.listInFlight > 0) return;
    // A refused detail (shown as not found in the drawer) or another area reset the session
    // (for example a new sign-in): load this account's memories again.
    void this.reload(savedFiltersFromQuery(this.store.filters(), this.route.snapshot.queryParamMap));
    void this.store.loadConfigurationStatus();
    void this.actions.loadReviewCount();
  }

  /**
   * One single call per memory, then the result banner and a fresh list. Only a 401 goes to the
   * store's session reset; a refused memory (403) is listed as failed like a conflict.
   */
  private async runBulk(items: ReadonlyArray<MemorySummary>, action: SavedBulkAction): Promise<void> {
    if (items.length === 0) return;
    const epoch = this.store.resetEpoch();
    const pending = this.bulk.run(items, action);
    // The pressed button (or the Forget dialog's) is gone: Stop takes focus, or the result when it is already done.
    this.focusRunTarget();
    const outcome = await pending;
    if (this.store.resetEpoch() !== epoch || !outcome) return;
    if (outcome.authStatus === 401) {
      this.toast.show({ message: "You were signed out, so the rest weren't changed. Sign in again, then try once more.", tone: 'danger' });
      this.store.reportAuthFailure({ status: 401 });
      return;
    }
    const open = this.selectedId();
    const openChanged = open !== null && outcome.succeeded.includes(open);
    if (openChanged && action === 'forget') this.closeDetail();
    else if (openChanged) this.patchOpenDetail(outcome.changed.find((detail) => detail.id === open));
    await this.reload();
    this.focusRunTarget();
  }

  /**
   * The open memory changed under the drawer: merge the changed fields into it in place. A full
   * loadDetail would start a new detail generation, so an edit being saved there would look stale
   * and report a failure although Core saved it. A newer copy (for example that save) is kept.
   */
  private patchOpenDetail(changed: MemoryDetail | undefined): void {
    if (!changed) return;
    this.store.selected.update((current) => (current && current.id === changed.id && current.version < changed.version
      ? { ...current, pinned: changed.pinned, status: changed.status, version: changed.version, updatedAt: changed.updatedAt }
      : current));
  }

  /** Stop while running, else the result banner; tries a few ticks so it lands after the view updates. */
  private focusRunTarget(tries = 3): void {
    setTimeout(() => {
      const done = this.bulk.running() ? this.bar?.focusStop() : this.outcomeBanner?.focus();
      if (!done && tries > 0) this.focusRunTarget(tries - 1);
    }, 0);
  }

  /** After the list itself was refused: 401 shows the session card, 403 the no-permission state. */
  private markRefused(status: number | null): boolean {
    if (status === 401) { this.signedOut.set(true); return true; }
    if (status === 403) { this.forbidden.set(true); return true; }
    return false;
  }

  /** Hands `?action=` to the detail once, then drops it from the URL (Pin from a row never goes through here). */
  private takeAction(params: ParamMap): void {
    const raw = params.get('action');
    if (raw === null) return;
    const id = this.route.snapshot.paramMap.get('id');
    const action = detailActions.find((value) => value === raw);
    if (id && action) this.pendingAction.set({ id, action });
    setTimeout(() => void this.router.navigate([], { relativeTo: this.route, queryParams: { action: null }, queryParamsHandling: 'merge', replaceUrl: true }));
  }

  private restoreRowFocus(): void {
    const id = this.focusMemoryId;
    if (!id || typeof document === 'undefined') return;
    setTimeout(() => document.getElementById(`memory-row-${id}`)?.focus());
  }
}

function scopeQuery(scope?: MemoryScope): Record<string, string> {
  return scope?.type === 'agent' ? { scopeType: 'agent', agentProfileId: scope.agentProfileId } : scope ? { scopeType: 'user' } : {};
}

function scopeFromQuery(params: ParamMap): MemoryScope | undefined {
  const type = params.get('scopeType');
  const agentProfileId = params.get('agentProfileId');
  if (type === 'agent' && agentProfileId) return { type: 'agent', agentProfileId };
  if (type === 'user') return { type: 'user' };
  return undefined;
}
