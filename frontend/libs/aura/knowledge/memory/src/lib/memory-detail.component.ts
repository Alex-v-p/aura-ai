import {
  afterNextRender, ChangeDetectionStrategy, Component, computed, DestroyRef, effect, ElementRef, EventEmitter, inject, Injector, Input, Output, signal, untracked,
} from '@angular/core';
import type { MemoryDetail, MemoryLifecycleStatus, MemoryScope } from '@aura/aura-api-client';
import { AgentStore } from '@aura/aura/interaction/agents';
import {
  AuraToastService, ButtonComponent, EmptyStateComponent, ErrorStateComponent, IconComponent, LoadingStateComponent, MenuComponent,
  MenuItemComponent, MenuSeparatorComponent, MenuTriggerDirective, NoPermissionComponent, PillComponent, StatusMessageComponent,
} from '@aura/shared/ui';
import { MemoryDetailActions, type MemoryActionResult } from './memory-detail-actions.service';
import { MemoryDetailAdvancedComponent } from './memory-detail-advanced.component';
import { MemoryDetailBannerComponent } from './memory-detail-banner.component';
import { correctDraftChanged, correctDraftFrom, MemoryDetailCorrectComponent, type MemoryCorrectDraft } from './memory-detail-correct.component';
import { MemoryDetailDeleteDialogComponent } from './memory-detail-delete-dialog.component';
import { MemoryDetailInfoComponent } from './memory-detail-info.component';
import { MemoryDetailLinkDialogComponent, type MemoryLinkChoice } from './memory-detail-link-dialog.component';
import { MemoryDetailStatusDialogComponent } from './memory-detail-status-dialog.component';
import {
  kindWord, MEMORY_PURGE_PHRASE, scopeWord, shortDate, statusDialogCopy, statusTone, statusWord, type MemoryDetailAction, type MemoryStatusTarget,
} from './memory-detail-words';
import { editReasonToSend } from './memory-edit-support';
import { memoryCurrentReturnPath, memorySignInUrl } from './memory-sign-in';
import { MemoryStore } from './memory-store';

type Dialog = 'status' | 'delete' | 'link' | null;
type Failure = 'session' | 'forbidden' | 'conflict' | 'error';
/** What `navigate` emits: another memory to open, in the scope of the current one (links never cross scopes). */
export interface MemoryDetailNavigation { readonly id: string; readonly scope?: MemoryScope }

/** Agent names for "Only ..." are loaded at most once per page load when nothing else has loaded them. */
let agentNamesRequested = false;

/**
 * MEM-05…MEM-17 and MEM-30: the memory detail with all its actions. The list page embeds it in an
 * aura-drawer on /memory/:id (full-width sheet on phones). Outputs tell the page to close, reload or
 * open another memory.
 */
@Component({
  selector: 'aura-memory-detail',
  standalone: true,
  imports: [
    ButtonComponent, EmptyStateComponent, ErrorStateComponent, IconComponent, LoadingStateComponent, MenuComponent, MenuItemComponent,
    MenuSeparatorComponent, MenuTriggerDirective, NoPermissionComponent, PillComponent, StatusMessageComponent,
    MemoryDetailAdvancedComponent, MemoryDetailBannerComponent, MemoryDetailCorrectComponent, MemoryDetailDeleteDialogComponent, MemoryDetailInfoComponent,
    MemoryDetailLinkDialogComponent, MemoryDetailStatusDialogComponent,
  ],
  providers: [MemoryDetailActions],
  host: { '(keydown.escape)': 'onEscape($event)' },
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="detail">
      @if (view() !== 'empty') {
        <button class="back" type="button" (click)="back()"><aura-icon name="arrow-left" [size]="16" />Back to Memory</button>
      }

      @switch (view()) {
        @case ('empty') {
          <aura-empty-state icon="brain" title="Select a memory" message="See where it came from, its history, and change or remove it." [headingLevel]="3" />
        }
        @case ('loading') {
          <aura-loading-state label="Loading details" skeleton="text" [count]="4" />
        }
        @case ('error') {
          <aura-error-state [headingLevel]="3" title="Memory details are unavailable" message="We couldn't load this memory. It wasn't changed." (retry)="retry()" />
        }
        @case ('not-found') {
          <aura-empty-state icon="search" title="We can't find this memory" message="It may have been deleted, or the link is wrong." [headingLevel]="3">
            <button auraButton type="button" icon="arrow-left" (click)="back()">Back to Memory</button>
          </aura-empty-state>
        }
        @case ('session') {
          <aura-status-message tone="warning" title="Your session ended" live="assertive">
            <p class="msg">{{ sessionEnded() === 'action' ? "Your change wasn't saved. Sign in again, then try it once more." : 'Sign in again to see your memory. Nothing was changed.' }}</p>
            <a auraButton variant="primary" size="sm" [href]="signInHref()">Sign in again</a>
          </aura-status-message>
        }
        @case ('forbidden') {
          <aura-no-permission compact [headingLevel]="3" [action]="forbiddenAction() ?? 'change this memory'" />
          <button auraButton type="button" icon="arrow-left" (click)="back()">Back to Memory</button>
        }
        @case ('ready') {
          @if (detail(); as d) {
            <header class="head">
              @if (correcting() && draft(); as value) {
                <aura-memory-detail-correct [draft]="value" (draftChange)="draft.set($event)" [saving]="store.saving()" [error]="correctError()" [conflict]="correctConflict()"
                  (save)="saveCorrect($event)" (cancelled)="cancelCorrect()" (reloadLatest)="reloadLatest()" />
              } @else {
                <h3 class="title">{{ d.currentRevision.content }}</h3>
              }
              <div class="meta">
                @if (d.pinned) { <aura-pill tone="accent">Pinned</aura-pill> }
                @if (d.status !== 'active') { <aura-pill [tone]="statusTone(d.status)">{{ statusWord(d.status) }}</aura-pill> }
                <aura-pill [dot]="false">{{ kindWord(d.currentRevision.kind) }}</aura-pill>
                <span class="updated">Updated {{ date(d.updatedAt) }}</span>
              </div>
            </header>

            @if (!correcting()) {
              <aura-memory-detail-banner [detail]="d" [disabled]="saving()" (turnBackOn)="openStatus('active')" />

              <div class="actions">
                @if (d.status === 'archived') {
                  <button auraButton variant="primary" size="sm" type="button" icon="undo" [disabled]="saving()" (click)="openStatus('active')">Bring back</button>
                  <button auraButton variant="danger" size="sm" type="button" icon="trash" [disabled]="saving()" (click)="openDialog('delete')">Delete permanently</button>
                } @else {
                  <button auraButton size="sm" type="button" icon="pencil" data-edit-memory (click)="openCorrect()">Edit</button>
                  <button auraButton size="sm" type="button" icon="pin" [attr.aria-pressed]="d.pinned" [busy]="pinning()" [disabled]="saving()" (click)="togglePin()">{{ d.pinned ? 'Unpin' : 'Pin' }}</button>
                  <button auraButton variant="ghost" size="sm" type="button" iconEnd="chevron-down" [auraMenuTriggerFor]="moreMenu" data-more-actions>More actions</button>
                }
              </div>
            }
            @if (inlineError(); as message) { <aura-status-message tone="danger" live="assertive">{{ message }}</aura-status-message> }

            <ng-template #moreMenu>
              <aura-menu aria-label="More actions">
                @if (d.status === 'active' || d.status === 'dormant') {
                  <button auraMenuItem icon="pause" (triggered)="openStatus('disabled')">Turn off</button>
                } @else {
                  <button auraMenuItem icon="play" (triggered)="openStatus('active')">Turn back on</button>
                }
                <button auraMenuItem icon="archive" (triggered)="openStatus('archived')">Archive</button>
                <button auraMenuItem icon="workflow" (triggered)="openDialog('link')">Link to another memory…</button>
                <aura-menu-separator />
                <button auraMenuItem icon="trash" tone="danger" (triggered)="openDialog('delete')">Delete permanently…</button>
              </aura-menu>
            </ng-template>

            <aura-memory-detail-info [detail]="d" [scopeLabel]="scopeLabel()" />
            <aura-memory-detail-advanced [detail]="d" [knownTexts]="knownTexts()" (navigate)="openLinked($event)" />
          }
        }
      }
    </div>

    @if (dialogDetail(); as dd) {
      <aura-memory-detail-status-dialog [open]="dialog() === 'status'" [target]="statusTarget()" [from]="statusFrom()" [text]="dd.currentRevision.content"
        [scopeLabel]="dialogScopeLabel()" [saving]="saving()" [error]="dialogError()" (confirm)="confirmStatus()" (cancelled)="closeDialog()" />
      <aura-memory-detail-delete-dialog [open]="dialog() === 'delete'" [text]="dd.currentRevision.content" [canArchive]="dd.status !== 'archived'"
        [saving]="saving()" [error]="dialogError()" (confirm)="confirmDelete()" (cancelled)="closeDialog()" (archiveInstead)="archiveInstead()" />
      @if (dialog() === 'link') {
        <aura-memory-detail-link-dialog [open]="true" [detail]="dd" [agentName]="agentName()" [saving]="saving()" [error]="dialogError()"
          (link)="confirmLink($event)" (cancelled)="closeDialog()" />
      }
    }
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .detail { display: flex; flex-direction: column; gap: var(--space-4); min-width: 0; }
    .back { align-items: center; align-self: flex-start; background: none; border: 0; border-radius: var(--r-sm); color: var(--accent-text); cursor: pointer; display: none; font: var(--text-label); gap: var(--space-1); min-height: 44px; padding: 0 4px; }
    .back:hover { color: var(--accent-hover); }
    .head { display: flex; flex-direction: column; gap: 10px; }
    .title { font: var(--text-section); font-size: 1.125rem; line-height: 1.35; margin: 0; overflow-wrap: anywhere; white-space: pre-line; }
    .meta { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-2); }
    .updated { color: var(--text-muted); font: var(--text-meta); }
    .actions { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-2); }
    .msg { margin: 0 0 var(--space-2); }
    aura-memory-detail-info { margin-top: var(--space-2); }
    @media (max-width: 760px) { .back { display: inline-flex; } }
  `],
})
export class MemoryDetailComponent {
  readonly memoryIdValue = signal<string>('');
  @Input() set memoryId(value: string) { this.memoryIdValue.set(value); }
  readonly scopeValue = signal<MemoryScope | undefined>(undefined);
  @Input() set scope(value: MemoryScope | undefined) { this.scopeValue.set(value); }
  readonly actionValue = signal<MemoryDetailAction | null>(null);
  @Input() set action(value: MemoryDetailAction | null) { this.actionValue.set(value); }
  @Output() readonly closed = new EventEmitter<void>();
  @Output() readonly changed = new EventEmitter<void>();
  @Output() readonly navigate = new EventEmitter<MemoryDetailNavigation>();

  readonly store = inject(MemoryStore);
  private readonly agents = inject(AgentStore);
  private readonly toast = inject(AuraToastService);
  private readonly actions = inject(MemoryDetailActions);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private alive = true;
  private loadKey = '';
  private actionKey = '';
  private retryNeedsReload = false;

  readonly sessionEnded = signal<'load' | 'action' | null>(null);
  readonly forbiddenAction = signal<string | null>(null);
  readonly notFound = signal(false);
  readonly deleted = signal(false);
  readonly inlineError = signal<string | null>(null);
  readonly correcting = signal(false);
  readonly draft = signal<MemoryCorrectDraft | null>(null);
  readonly correctError = signal<string | null>(null);
  readonly correctConflict = signal(false);
  readonly dialog = signal<Dialog>(null);
  readonly statusTarget = signal<MemoryStatusTarget>('disabled');
  readonly statusFrom = signal<MemoryLifecycleStatus>('active');
  readonly dialogError = signal(false);
  readonly working = signal(false);
  readonly pinning = signal(false);
  /** The memory a dialog was opened for, kept while the detail reloads before a retry. */
  readonly dialogDetail = signal<MemoryDetail | null>(null);
  readonly dialogScopeLabel = computed(() => { const detail = this.dialogDetail(); return detail ? scopeWord(detail.scope, this.agentName()) : ''; });

  readonly detail = computed<MemoryDetail | null>(() => { const selected = this.store.selected(); return selected && selected.id === this.memoryIdValue() ? selected : null; });
  readonly view = computed(() => {
    if (!this.memoryIdValue()) return 'empty';
    if (this.deleted()) return 'gone';
    if (this.sessionEnded()) return 'session';
    if (this.forbiddenAction()) return 'forbidden';
    if (this.detail()) return 'ready';
    if (this.store.detailLoading()) return 'loading';
    if (this.notFound()) return 'not-found';
    if (this.store.detailError()) return 'error';
    return 'loading';
  });
  readonly saving = computed(() => this.working() || this.store.saving());
  readonly agentName = computed(() => {
    const scope = this.detail()?.scope ?? this.dialogDetail()?.scope;
    return scope?.type === 'agent' ? this.agents.agents().find((agent) => agent.id === scope.agentProfileId)?.displayName ?? null : null;
  });
  readonly scopeLabel = computed(() => { const detail = this.detail(); return detail ? scopeWord(detail.scope, this.agentName()) : ''; });
  readonly knownTexts = computed(() => new Map([...this.store.pinnedMemories().items, ...this.store.memories().items].map((item) => [item.id, item.currentRevision.content])));
  readonly statusWord = statusWord;
  readonly statusTone = statusTone;
  readonly date = shortDate;
  readonly kindWord = kindWord;

  constructor() {
    inject(DestroyRef).onDestroy(() => { this.alive = false; });
    if (this.agents.agents().length === 0 && !agentNamesRequested) { agentNamesRequested = true; void this.agents.load(); }
    effect(() => {
      const id = this.memoryIdValue();
      const scope = this.scopeValue();
      untracked(() => void this.load(id, scope));
    });
    effect(() => {
      const detail = this.detail();
      const action = this.actionValue();
      if (detail && action) untracked(() => this.runAction(detail, action));
    });
    // Another part of the app may end the session (401/403) while this is open.
    let epoch = this.store.resetEpoch();
    effect(() => {
      const next = this.store.resetEpoch();
      if (next === epoch) return;
      epoch = next;
      untracked(() => { if (this.store.lastErrorStatus() === 401 && !this.sessionEnded()) this.sessionEnded.set('load'); });
    });
  }

  async load(id: string, scope: MemoryScope | undefined): Promise<void> {
    const key = `${id}:${scope?.type ?? ''}:${scope?.type === 'agent' ? scope.agentProfileId : ''}`;
    if (key === this.loadKey) return;
    this.loadKey = key;
    this.resetLocal();
    if (!id) return;
    await this.reload();
  }

  async retry(): Promise<void> { await this.reload(); }

  private async reload(): Promise<MemoryDetail | null> {
    const key = this.loadKey;
    this.notFound.set(false);
    const detail = await this.store.loadDetail(this.memoryIdValue(), this.scopeValue());
    if (key !== this.loadKey || detail) return detail;
    const status = this.store.lastErrorStatus();
    if (status === 401) this.sessionEnded.set('load');
    // A memory in a scope you can't use looks exactly like a missing one (MEM-17).
    else if (status === 403 || status === 404) this.notFound.set(true);
    return null;
  }

  private runAction(detail: MemoryDetail, action: MemoryDetailAction): void {
    const key = `${detail.id}:${action}`;
    if (key === this.actionKey) return;
    this.actionKey = key;
    if (action === 'correct') this.openCorrect();
    else if (action === 'disable' && detail.status !== 'disabled') this.openStatus('disabled');
    else if (action === 'reactivate' && detail.status !== 'active') this.openStatus('active');
    else if (action === 'archive' && detail.status !== 'archived') this.openStatus('archived');
    else if (action === 'link') this.openDialog('link');
    else if (action === 'delete') this.openDialog('delete');
    else if (action === 'pin' && !detail.pinned) void this.togglePin();
  }

  // Edit in place (MEM-09). The action is still called 'correct' so `?action=correct` links keep working.
  openCorrect(): void {
    const detail = this.detail();
    if (!detail) return;
    if (!this.correcting()) this.draft.set(correctDraftFrom(detail.currentRevision));
    this.correctError.set(null);
    this.correctConflict.set(false);
    this.correcting.set(true);
    afterNextRender(() => {
      const box = this.host.nativeElement.querySelector<HTMLTextAreaElement>('aura-memory-detail-correct textarea[name="content"]');
      if (!box) return;
      box.focus();
      box.setSelectionRange(box.value.length, box.value.length);
    }, { injector: this.injector });
  }
  cancelCorrect(): void {
    this.correcting.set(false); this.correctError.set(null); this.correctConflict.set(false);
    this.focusEdit();
  }
  async saveCorrect(draft: MemoryCorrectDraft): Promise<void> {
    const detail = this.detail();
    if (!detail || this.store.saving()) return;
    // Nothing to save: close the form instead of adding an identical version to History.
    if (!correctDraftChanged(draft, detail.currentRevision)) { this.cancelCorrect(); this.toast.show({ message: 'Nothing changed, so nothing was saved.' }); return; }
    this.correctError.set(null);
    const ok = await this.store.correct(detail.id, {
      content: draft.content.trim(), reason: editReasonToSend(draft.reason), kind: draft.kind, confidence: draft.confidence,
      importance: draft.importance, halfLifeDays: draft.halfLifeDays, expectedVersion: detail.version,
    });
    if (ok) {
      this.correcting.set(false);
      this.toast.show({ message: 'Saved. The old version is in History.', tone: 'success' });
      this.focusEdit();
      this.emitChanged();
      return;
    }
    const failure = this.failure('edit this memory');
    this.correctConflict.set(failure === 'conflict');
    this.correctError.set(failure === 'conflict'
      ? 'Someone changed this memory a moment ago. Your changes are still here: load the latest version, then save again.'
      : 'Your changes are still here. Try again.');
  }
  async reloadLatest(): Promise<void> {
    if (await this.reload()) { this.correctConflict.set(false); this.correctError.set(null); }
  }

  // Pin
  async togglePin(): Promise<void> {
    const detail = this.detail();
    if (!detail || this.saving()) return;
    const next = !detail.pinned;
    this.inlineError.set(null);
    this.pinning.set(true);
    const ok = await this.store.setPinned(next);
    this.pinning.set(false);
    if (ok) {
      const { id, scope } = detail;
      this.toast.undo(next ? 'Pinned. Aura keeps this until you unpin it.' : 'Unpinned.', () => void this.undo(
        () => this.store.setPinned(!next), () => this.actions.restorePin(id, scope, !next), id));
      this.emitChanged();
      return;
    }
    if (this.failure(next ? 'pin this memory' : 'unpin this memory') !== 'session') this.inlineError.set(next ? "Couldn't pin it. Nothing was changed. Try again." : "Couldn't unpin it. Nothing was changed. Try again.");
  }

  // Dialogs (MEM-12 to MEM-15)
  openStatus(target: MemoryStatusTarget): void {
    const detail = this.detail();
    if (!detail) return;
    this.statusTarget.set(target);
    this.statusFrom.set(detail.status);
    this.openDialog('status');
  }
  openDialog(dialog: Exclude<Dialog, null>): void {
    this.dialogDetail.set(this.detail());
    this.dialogError.set(false);
    this.retryNeedsReload = false;
    this.dialog.set(dialog);
  }
  closeDialog(): void { if (!this.saving()) this.endDialog(); }
  private endDialog(): void {
    this.dialog.set(null);
    // A dialog opened from the More actions menu has no opener left to return focus to.
    this.focusAfterRender('[data-more-actions]', true);
  }

  async confirmStatus(): Promise<void> {
    if (!(await this.ready())) return;
    const detail = this.detail();
    if (!detail) return;
    const target = this.statusTarget();
    const from = detail.status;
    this.dialogError.set(false);
    if (await this.store.setStatus(target)) {
      this.endDialog();
      const { id, scope } = detail;
      // "Not used lately" is worked out by Aura, so Undo turns the memory back on instead.
      const restore: MemoryLifecycleStatus = from === 'dormant' ? 'active' : from;
      this.toast.undo(statusDialogCopy(target, detail.currentRevision.content, from).toast, () => void this.undo(
        () => this.store.setStatus(restore), () => this.actions.restoreStatus(id, scope, restore), id));
      this.emitChanged();
      if (target === 'archived') this.emitClosed();
      return;
    }
    this.dialogFailed(target === 'disabled' ? 'turn off this memory' : target === 'archived' ? 'archive this memory' : 'turn this memory back on');
  }

  async confirmLink(choice: MemoryLinkChoice): Promise<void> {
    if (!(await this.ready())) return;
    const detail = this.detail();
    if (!detail) return;
    this.dialogError.set(false);
    if (choice.kind === 'disputed') {
      if (await this.store.setStatus('disputed', choice.target.id)) this.linked('Linked. This memory is now marked as contradicted.', choice.target.id);
      else this.dialogFailed('link these memories');
      return;
    }
    this.working.set(true);
    const result = await this.actions.markReplaced(choice.target, detail.id);
    this.working.set(false);
    if (result.ok) {
      this.linked('Linked. The older memory is now marked as replaced.', choice.target.id);
      void this.reload();
      return;
    }
    if (result.status === 401 || result.status === 403) {
      this.store.reportAuthFailure(result.error);
      this.dialog.set(null);
      if (result.status === 401) this.sessionEnded.set('action'); else this.forbiddenAction.set('link these memories');
      return;
    }
    this.dialogError.set(true);
  }

  async confirmDelete(): Promise<void> {
    if (!(await this.ready())) return;
    if (this.store.selected()?.id !== this.memoryIdValue()) { this.dialogError.set(true); return; }
    if (await this.store.purgeSelected(MEMORY_PURGE_PHRASE)) {
      this.deleted.set(true);
      this.dialog.set(null);
      this.toast.show({ message: 'Deleted permanently.' });
      this.emitChanged();
      this.emitClosed();
      return;
    }
    this.dialogFailed('delete this memory');
  }
  archiveInstead(): void { this.dialog.set(null); queueMicrotask(() => this.openStatus('archived')); }

  back(): void { this.emitClosed(); }
  openLinked(id: string): void { if (this.alive) this.navigate.emit({ id, scope: this.dialogDetail()?.scope ?? this.detail()?.scope }); }
  signInHref(): string { return memorySignInUrl(memoryCurrentReturnPath()); }

  /**
   * Escape inside one of our dialogs must close only that dialog, not the drawer around this
   * component; Escape while editing cancels the edit (not while it saves) and keeps the drawer open.
   */
  onEscape(event: Event): void {
    if (this.dialog() !== null) { event.stopPropagation(); return; }
    if (!this.correcting()) return;
    event.stopPropagation();
    // Escape never throws away typed text (a reason included): it closes the form only when nothing was typed or changed.
    const draft = this.draft(), detail = this.detail();
    const typed = !!draft && (!!draft.reason.trim() || (!!detail && correctDraftChanged(draft, detail.currentRevision)));
    if (this.store.saving() || typed) return;
    this.cancelCorrect();
  }

  /** Back to the Edit button (or the first action of an archived memory) once the form is gone. */
  private focusEdit(): void { this.focusAfterRender('[data-edit-memory], .actions button'); }
  private focusAfterRender(selector: string, onlyIfLost = false): void {
    afterNextRender(() => {
      const active = document.activeElement;
      if (onlyIfLost && active && active !== document.body) return;
      this.host.nativeElement.querySelector<HTMLElement>(selector)?.focus();
    }, { injector: this.injector });
  }
  /** After a version conflict the retry reloads first, so it uses the latest version. */
  private async ready(): Promise<boolean> {
    if (!this.retryNeedsReload) return true;
    this.retryNeedsReload = false;
    return (await this.reload()) !== null;
  }
  private dialogFailed(action: string): void {
    const failure = this.failure(action);
    if (failure === 'session' || failure === 'forbidden') { this.dialog.set(null); return; }
    this.retryNeedsReload = failure === 'conflict';
    this.dialogError.set(true);
  }
  private linked(message: string, otherId: string): void {
    this.endDialog();
    this.toast.show({ message, tone: 'success', actionLabel: 'Open it', action: () => this.openLinked(otherId) });
    this.emitChanged();
  }
  private failure(action: string): Failure {
    const status = this.store.lastErrorStatus();
    if (status === 401) { this.sessionEnded.set('action'); return 'session'; }
    if (status === 403) { this.forbiddenAction.set(action); return 'forbidden'; }
    return status === 409 ? 'conflict' : 'error';
  }
  /** Undo through the store while this memory is open, otherwise straight through the API. */
  private async undo(viaStore: () => Promise<boolean>, viaApi: () => Promise<MemoryActionResult>, id: string): Promise<void> {
    const open = this.alive && this.detail()?.id === id;
    const ok = open ? await viaStore() : (await viaApi()).ok;
    if (!ok) { this.toast.show({ message: "Couldn't undo that. Open the memory and try again.", tone: 'danger' }); return; }
    if (open) this.emitChanged(); else void this.store.load();
  }
  private emitChanged(): void { if (this.alive) this.changed.emit(); }
  private emitClosed(): void { if (this.alive) this.closed.emit(); }
  private resetLocal(): void {
    this.sessionEnded.set(null); this.forbiddenAction.set(null); this.notFound.set(false); this.deleted.set(false); this.inlineError.set(null);
    this.correcting.set(false); this.draft.set(null); this.correctError.set(null); this.correctConflict.set(false);
    this.dialog.set(null); this.dialogError.set(false); this.retryNeedsReload = false; this.actionKey = '';
  }
}
