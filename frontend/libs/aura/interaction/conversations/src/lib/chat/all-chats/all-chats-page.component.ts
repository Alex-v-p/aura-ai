import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import {
  AuraInputDirective, AuraToastService, ButtonComponent, ChipComponent, EmptyStateComponent, ErrorStateComponent, FieldComponent,
  IconButtonComponent, LoadMoreComponent, LoadingStateComponent, MenuComponent, MenuItemComponent, MenuLabelComponent,
  MenuSeparatorComponent, MenuTriggerDirective, PageComponent, PageHeaderComponent, PillComponent, StatusMessageComponent,
  TruncateComponent,
} from '@aura/shared/ui';
import { AgentStore } from '@aura/aura/interaction/agents';
import { ConversationStore, type Conversation } from '../../conversation-store';
import type { ConversationListFilters } from '../../conversation-api';
import { formatChatTime, groupChats, type ChatListItem } from './chat-list-groups';
import { RenameChatDialogComponent } from './rename-chat-dialog.component';

/** One row in the All chats list. */
export interface ChatRow extends ChatListItem {
  readonly assistant: string;
  readonly status: 'answering' | 'failed' | 'interrupted' | null;
}

interface AssistantOption { readonly id: string; readonly label: string; readonly note: string | null; }

/**
 * The All chats page (`/conversation?view=all`): search, assistant and archived filters, chats grouped
 * by Pinned / Today / Last 7 days / Older, a row menu (Open, Pin, Rename, Archive/Restore, Details)
 * with Undo toasts, and Load more.
 */
@Component({
  selector: 'aura-all-chats',
  standalone: true,
  imports: [
    RouterLink, PageComponent, PageHeaderComponent, ButtonComponent, IconButtonComponent, ChipComponent, FieldComponent,
    AuraInputDirective, MenuTriggerDirective, MenuComponent, MenuItemComponent, MenuLabelComponent, MenuSeparatorComponent,
    EmptyStateComponent, ErrorStateComponent, LoadingStateComponent, StatusMessageComponent, LoadMoreComponent, PillComponent,
    TruncateComponent, RenameChatDialogComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-page width="wide">
      <aura-page-header title="Chats" description="Every chat you've had with Aura.">
        <button auraButton type="button" variant="primary" icon="plus" (click)="newChat()">New chat</button>
      </aura-page-header>

      @if (signedOut()) {
        <aura-status-message tone="info" title="Your session ended">
          <p class="banner-text">Sign in again to see your chats. Nothing was changed.</p>
          <button auraButton type="button" variant="primary" size="sm" (click)="store.login()">Sign in again</button>
        </aura-status-message>
      } @else {
        <div class="toolbar" role="search" aria-label="Search and filter chats">
          <aura-field class="search" label="Search chats" for="all-chats-search" hideLabel>
            <input auraInput id="all-chats-search" type="search" placeholder="Search chats" autocomplete="off"
              [value]="filters().q ?? ''" (input)="onSearch($event)" />
          </aura-field>
          <div class="chips">
            <button auraChip type="button" icon="bot" [selected]="!!filters().agentProfileId" [auraMenuTriggerFor]="assistantMenu"
              [attr.aria-label]="'Assistant: ' + assistantLabel()">Assistant: {{ assistantLabel() }}</button>
            <button auraChip type="button" icon="archive" [selected]="showArchived()" (click)="toggleArchived()">Show archived</button>
            @if (hasFilters()) {
              <button auraButton type="button" variant="ghost" size="sm" icon="x" (click)="clearFilters()">Clear filters</button>
            }
          </div>
        </div>

        <ng-template #assistantMenu>
          <aura-menu aria-label="Show chats with">
            <aura-menu-label>Show chats with</aura-menu-label>
            <button auraMenuItem type="button" [icon]="!filters().agentProfileId ? 'check' : undefined" (triggered)="setAssistant(null)">All assistants</button>
            <aura-menu-separator />
            @if (agentStore.loading() && assistantOptions().length === 0) {
              <button auraMenuItem type="button" disabled>Loading assistants…</button>
            }
            @for (option of assistantOptions(); track option.id) {
              <button auraMenuItem type="button" [icon]="filters().agentProfileId === option.id ? 'check' : undefined" (triggered)="setAssistant(option.id)">
                <span class="option-label">{{ option.label }}</span>
                @if (option.note) { <span class="sr-only">, </span><span class="option-note">{{ option.note }}</span> }
              </button>
            }
          </aura-menu>
        </ng-template>

        @if (showInitialLoading()) {
          <aura-loading-state label="Loading chats" skeleton="row" [count]="6" />
        } @else if (store.libraryError() && rows().length === 0) {
          <aura-error-state title="Couldn't load chats" message="We couldn't load your chats. Your chats are safe. Try again in a moment." (retry)="retryLoad()" />
        } @else {
          @if (store.libraryError()) {
            <aura-status-message tone="danger" title="Couldn't update the list">
              <p class="banner-text">{{ hasFilters() ? "Couldn't apply the filters. Showing your last results." : "Couldn't load more chats. Showing what's here." }}</p>
              <div class="banner-actions">
                <button auraButton type="button" size="sm" (click)="retryLoad()">Try again</button>
                @if (hasFilters()) { <button auraButton type="button" variant="ghost" size="sm" (click)="clearFilters()">Clear filters</button> }
              </div>
            </aura-status-message>
          }

          @if (rows().length === 0) {
            @if (hasFilters()) {
              <aura-empty-state filtered title="No chats match these filters" message="Try another word, or show archived chats too." (clearFilters)="clearFilters()" />
            } @else {
              <aura-empty-state icon="message-circle" title="Your chats will appear here" message="Ask Aura anything to start your first one.">
                <button auraButton type="button" variant="primary" icon="plus" (click)="newChat()">New chat</button>
              </aura-empty-state>
            }
          } @else {
            <div class="list" [class.reloading]="store.libraryLoading()" [attr.aria-busy]="store.libraryLoading() ? 'true' : null">
              @if (store.libraryLoading()) { <div class="progress" role="status"><span class="sr-only">Updating chats…</span></div> }
              @if (hasFilters()) {
                <p class="match-count" aria-live="polite">{{ matchText() }}</p>
              }
              @for (group of groups(); track group.id) {
                <section class="group" [attr.aria-labelledby]="'chat-group-' + group.id">
                  <h2 class="group-title" [id]="'chat-group-' + group.id">{{ group.label }}</h2>
                  <ul class="rows">
                    @for (row of group.items; track row.id) {
                      <li class="row">
                        <a class="row-link" [routerLink]="['/conversation', row.id]">
                          <span class="row-main">
                            <aura-truncate class="row-title" [text]="row.title" />
                            <span class="row-meta">{{ row.assistant }} · {{ timeFor(row, group.id === 'pinned') }}@if (row.pinned && !row.archived) {<span class="sr-only">, pinned</span>}</span>
                          </span>
                          @if (row.pinned && !row.archived && group.id !== 'pinned') { <aura-pill tone="accent" [dot]="false">Pinned</aura-pill> }
                          @if (row.archived) { <aura-pill tone="neutral" [dot]="false">Archived</aura-pill> }
                          @if (row.status === 'answering') { <aura-pill tone="info">Answering</aura-pill> }
                          @if (row.status === 'failed') { <aura-pill tone="danger">Last answer failed</aura-pill> }
                          @if (row.status === 'interrupted') { <aura-pill tone="warning">Last answer interrupted</aura-pill> }
                        </a>
                        <button auraIconButton type="button" size="sm" icon="ellipsis" class="row-menu"
                          [attr.aria-label]="'Actions for ' + row.title" title="Chat actions"
                          [auraMenuTriggerFor]="rowMenu" [auraMenuTriggerData]="{ $implicit: row }"></button>
                      </li>
                    }
                  </ul>
                </section>
              }
              <aura-load-more [shown]="rows().length" [hasMore]="store.hasMoreConversations()" [loading]="store.libraryLoadingMore()"
                itemLabel="chats" (loadMore)="loadMore()" />
            </div>
          }
        }
      }
    </aura-page>

    <ng-template #rowMenu let-row>
      <aura-menu [attr.aria-label]="'Actions for ' + row.title">
        <button auraMenuItem type="button" icon="external-link" (triggered)="open(row)">Open</button>
        @if (!row.archived) {
          <button auraMenuItem type="button" icon="pin" (triggered)="togglePin(row)">{{ row.pinned ? 'Unpin' : 'Pin to top' }}</button>
          <button auraMenuItem type="button" icon="pencil" (triggered)="startRename(row)">Rename</button>
          <button auraMenuItem type="button" icon="archive" (triggered)="archive(row)">Archive</button>
        } @else {
          <button auraMenuItem type="button" icon="undo" (triggered)="restore(row)">Restore</button>
        }
        <aura-menu-separator />
        <button auraMenuItem type="button" icon="info" (triggered)="details(row)">Details (advanced)</button>
      </aura-menu>
    </ng-template>

    <aura-rename-chat-dialog [open]="renaming() !== null" [title]="renaming()?.title ?? ''" [saving]="renameSaving()"
      [error]="renameError()" (save)="saveRename($event)" (closed)="closeRename()" />
  `,
  styles: [`
    :host { display: block; }
    .toolbar { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-3); }
    .search { flex: 1 1 260px; max-width: 420px; min-width: 0; }
    .chips { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-2); }
    .option-label { display: block; }
    .option-note { color: var(--text-muted); display: block; font: var(--text-meta); }
    .banner-text { margin: 0 0 var(--space-2); }
    .banner-actions { display: flex; flex-wrap: wrap; gap: var(--space-2); }
    .list { display: flex; flex-direction: column; gap: var(--space-6); min-width: 0; position: relative; }
    .list.reloading .group { opacity: .6; }
    .progress { background: var(--accent); border-radius: var(--r-sm); height: 2px; left: 0; position: absolute; right: 0; top: calc(-1 * var(--space-3)); }
    .match-count { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    .group { min-width: 0; }
    .group-title { color: var(--text-muted); font: var(--text-nav-section); margin: 0 0 var(--space-2); }
    .rows { border: 1px solid var(--border); border-radius: var(--r-md); list-style: none; margin: 0; overflow: hidden; padding: 0; }
    .row { align-items: center; background: var(--surface); display: flex; gap: var(--space-2); min-width: 0; padding-right: var(--space-2); }
    .row + .row { border-top: 1px solid var(--border); }
    .row:hover { background: var(--surface-subtle); }
    .row-link { align-items: center; color: var(--text); display: flex; flex: 1 1 auto; gap: var(--space-3); min-height: 56px; min-width: 0; padding: var(--space-2) var(--space-4); text-decoration: none; }
    .row-link:focus-visible { outline: 2px solid var(--focus); outline-offset: -2px; }
    .row-main { display: flex; flex: 1 1 auto; flex-direction: column; gap: 2px; min-width: 0; }
    .row-title { font: var(--text-label); }
    .row-meta { color: var(--text-muted); font: var(--text-meta); }
    .row-menu { flex: 0 0 auto; }
    @media (max-width: 760px) {
      .search { flex-basis: 100%; max-width: none; }
      .row-link { flex-wrap: wrap; gap: var(--space-2); padding: var(--space-3); }
      .row-main { flex-basis: 100%; }
    }
    @media (prefers-reduced-motion: no-preference) { .list.reloading .group { transition: opacity .15s ease-out; } }
  `],
})
export class AllChatsPageComponent {
  readonly store = inject(ConversationStore);
  readonly agentStore = inject(AgentStore);
  private readonly router = inject(Router);
  private readonly toasts = inject(AuraToastService);

  readonly now = signal(Date.now());
  readonly renaming = signal<ChatRow | null>(null);
  readonly renameSaving = signal(false);
  readonly renameError = signal<string | null>(null);

  readonly filters = this.store.libraryFilters;
  readonly showArchived = computed(() => (this.filters().archiveState ?? 'active') !== 'active');
  readonly hasFilters = computed(() => Boolean(this.filters().q || this.filters().agentProfileId || this.showArchived()));
  readonly signedOut = computed(() => this.store.authState() === 'unauthenticated');
  readonly showInitialLoading = computed(() => this.store.loading() || (this.store.libraryLoading() && this.rows().length === 0));

  readonly assistantOptions = computed<ReadonlyArray<AssistantOption>>(() => this.agentStore.agents().map((agent) => ({
    id: agent.id,
    label: agent.displayName,
    note: agent.status === 'disabled' ? 'Turned off · older chats still show' : null,
  })));
  readonly assistantLabel = computed(() => {
    const id = this.filters().agentProfileId;
    if (!id) return 'All';
    return this.assistantOptions().find((option) => option.id === id)?.label ?? 'One assistant';
  });

  readonly rows = computed<ReadonlyArray<ChatRow>>(() => {
    const archiveState = this.filters().archiveState ?? 'active';
    const runStates = this.store.runStates();
    return this.store.conversations()
      .filter((conversation) => !conversation.id.startsWith('draft-'))
      .filter((conversation) => archiveState === 'all' || (archiveState === 'archived') === Boolean(conversation.archivedAt))
      .map((conversation) => this.toRow(conversation, runStates[conversation.id]));
  });
  readonly groups = computed(() => groupChats(this.rows(), this.now()));
  readonly matchText = computed(() => {
    const count = this.rows().length;
    const more = this.store.hasMoreConversations() ? '+' : '';
    const assistant = this.filters().agentProfileId ? ` ${this.assistantLabel()}` : ' these filters';
    return `${count}${more} ${count === 1 && !more ? 'chat matches' : 'chats match'}${assistant}`;
  });

  constructor() {
    const timer = setInterval(() => this.now.set(Date.now()), 60_000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  timeFor(row: ChatRow, withDay: boolean): string { return formatChatTime(row.updatedAt, this.now(), withDay); }

  newChat(): void { this.store.create(); void this.router.navigateByUrl('/conversation'); }

  onSearch(event: Event): void { this.applyFilters({ q: (event.target as HTMLInputElement).value }); }
  setAssistant(id: string | null): void { this.applyFilters({ agentProfileId: id ?? undefined }); }
  toggleArchived(): void { this.applyFilters({ archiveState: this.showArchived() ? 'active' : 'all' }); }
  clearFilters(): void { this.store.setLibraryFilters({ archiveState: 'active' }); }
  retryLoad(): void { void this.store.reloadConversationLibrary(); }
  loadMore(): void { void this.store.loadMoreConversations(); }

  open(row: ChatRow): void { void this.router.navigate(['/conversation', row.id]); }
  details(row: ChatRow): void {
    void this.router.navigate(['/conversation', row.id]).then(() => this.store.openRunInspector(row.id));
  }

  async togglePin(row: ChatRow): Promise<void> {
    const pinned = !row.pinned;
    try {
      await this.store.setPinned(row.id, pinned);
      this.toasts.undo(pinned ? 'Pinned to the top of your chats.' : 'Unpinned.', () => { void this.undoPin(row.id, !pinned); });
    } catch {
      this.toasts.show({
        message: pinned ? "Couldn't pin this chat." : "Couldn't unpin this chat.", tone: 'danger',
        actionLabel: 'Try again', action: () => { void this.togglePin(row); },
      });
    }
  }

  async archive(row: ChatRow): Promise<void> {
    if (await this.store.archiveConversation(row.id)) {
      this.toasts.undo('Chat archived.', () => { void this.undoArchive(row.id, false); });
    } else {
      this.toasts.show({ message: "Couldn't archive this chat.", tone: 'danger', actionLabel: 'Try again', action: () => { void this.archive(row); } });
    }
  }

  async restore(row: ChatRow): Promise<void> {
    if (await this.store.restoreConversation(row.id)) {
      this.toasts.undo('Chat restored.', () => { void this.undoArchive(row.id, true); });
    } else {
      this.toasts.show({ message: "Couldn't restore this chat.", tone: 'danger', actionLabel: 'Try again', action: () => { void this.restore(row); } });
    }
  }

  startRename(row: ChatRow): void { this.renameError.set(null); this.renaming.set(row); }
  closeRename(): void { if (!this.renameSaving()) { this.renaming.set(null); this.renameError.set(null); } }

  async saveRename(title: string): Promise<void> {
    const row = this.renaming();
    if (!row || this.renameSaving()) return;
    if (title === row.title) { this.closeRename(); return; }
    this.renameSaving.set(true); this.renameError.set(null);
    // Capture the old name before saving; the undo works from it, not from the row.
    const previous = row.title;
    const saved = await this.store.renameConversation(row.id, title);
    this.renameSaving.set(false);
    if (!saved) { this.renameError.set("Couldn't rename. Try again."); return; }
    this.renaming.set(null);
    this.toasts.undo(`Renamed to “${title}”.`, () => { void this.undoRename(row.id, previous); });
  }

  /**
   * Put the old name back. Works from the chat's latest state in the store, not the row captured at
   * rename time: another action (for example Archive, with its own toast) may have happened since.
   * Core refuses to rename an archived chat, so an archived chat is restored, renamed and archived again.
   */
  private async undoRename(id: string, previous: string): Promise<void> {
    const fail = () => this.toasts.show({ message: "Couldn't undo the rename. Try again from the chat menu.", tone: 'danger' });
    let latest = this.store.conversations().find((conversation) => conversation.id === id);
    if (!latest) {
      // Archiving drops the chat from the list while archived chats are hidden; bring it back first.
      this.store.setLibraryFilters({ ...this.filters(), archiveState: 'all' });
      await this.libraryReloaded();
      latest = this.store.conversations().find((conversation) => conversation.id === id);
      if (!latest) { fail(); return; }
    }
    if ((latest.title || 'Untitled chat') === previous) return;
    const wasArchived = Boolean(latest.archivedAt);
    if (wasArchived && !(await this.store.restoreConversation(id))) { fail(); return; }
    const renamed = await this.store.renameConversation(id, previous);
    if (wasArchived) await this.store.archiveConversation(id);
    if (!renamed) fail();
  }

  private applyFilters(change: Partial<ConversationListFilters>): void {
    this.store.setLibraryFilters({ ...this.filters(), ...change });
  }

  private async undoPin(id: string, pinned: boolean): Promise<void> {
    try { await this.store.setPinned(id, pinned); }
    catch { this.toasts.show({ message: "Couldn't undo. Try again from the chat menu.", tone: 'danger' }); }
  }

  private async undoArchive(id: string, archived: boolean): Promise<void> {
    // The store drops an archived chat from its list when archived chats are hidden, and it can only
    // restore a chat it still holds. Show archived chats first so the chat is back in the list.
    if (!this.store.conversations().some((conversation) => conversation.id === id)) {
      this.store.setLibraryFilters({ ...this.filters(), archiveState: 'all' });
      await this.libraryReloaded();
      if (!this.store.conversations().some((conversation) => conversation.id === id)) {
        this.toasts.show({ message: "Couldn't undo. Turn on Show archived to find the chat.", tone: 'danger' });
        return;
      }
    }
    const done = archived ? await this.store.archiveConversation(id) : await this.store.restoreConversation(id);
    if (!done) this.toasts.show({ message: "Couldn't undo. Try again from the chat menu.", tone: 'danger' });
  }

  /** `setLibraryFilters` starts its reload on a timer; wait for it to start and finish (at most 10s). */
  private async libraryReloaded(): Promise<void> {
    const tick = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
    await tick(0);
    for (let waited = 0; this.store.libraryLoading() && waited < 10_000; waited += 50) await tick(50);
  }

  private toRow(conversation: Conversation, runState: string | undefined): ChatRow {
    const status = conversation.currentRun?.status;
    const working = runState === 'working' || status === 'queued' || status === 'running' || status === 'cancel_requested';
    const failed = runState === 'error' || status === 'failed';
    const interrupted = runState === 'interrupted' || status === 'interrupted';
    return {
      id: conversation.id,
      title: conversation.title || 'Untitled chat',
      updatedAt: conversation.updatedAt,
      pinned: Boolean(conversation.pinned),
      pinnedAt: conversation.pinnedAt ?? null,
      archived: Boolean(conversation.archivedAt),
      assistant: conversation.agent?.displayName || 'Aura',
      status: working ? 'answering' : failed ? 'failed' : interrupted ? 'interrupted' : null,
    };
  }
}
