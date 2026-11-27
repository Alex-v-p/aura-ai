import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { branchNavigationAvailable } from './branch-navigation';
import { attachmentSelectionForHydration, shouldClearComposerDraftAfterAcceptance } from './conversation-store';

const sourceRoot = resolve(process.cwd(), 'libs/aura/interaction/conversations/src/lib');
const panelSource = readFileSync(resolve(sourceRoot, 'conversation-panel.component.ts'), 'utf8');
const storeSource = readFileSync(resolve(sourceRoot, 'conversation-store.ts'), 'utf8');
const apiSource = readFileSync(resolve(sourceRoot, 'conversation-api.ts'), 'utf8');
const threadSource = readFileSync(resolve(sourceRoot, 'chat/thread/chat-thread.component.ts'), 'utf8');
const editSource = readFileSync(resolve(sourceRoot, 'chat/thread/chat-message-edit.component.ts'), 'utf8');
const composerSource = readFileSync(resolve(sourceRoot, 'chat/composer/chat-composer.component.ts'), 'utf8');
const buttonSource = readFileSync(resolve(process.cwd(), 'libs/shared/ui/src/lib/button.component.ts'), 'utf8');
const branchNavigationSource = readFileSync(resolve(sourceRoot, 'branch-navigation.ts'), 'utf8');

describe('conversation branching web contract', () => {
  it('disables previous and next exactly at the active branch boundaries', () => {
    const branches = [{ id: 'root' }, { id: 'alternative' }, { id: 'latest' }];
    expect(branchNavigationAvailable(branches, 'root', -1)).toBe(false);
    expect(branchNavigationAvailable(branches, 'root', 1)).toBe(true);
    expect(branchNavigationAvailable(branches, 'latest', -1)).toBe(true);
    expect(branchNavigationAvailable(branches, 'latest', 1)).toBe(false);
  });

  it('exposes keyboard-operable edit, retry and version navigation controls in the thread', () => {
    expect(threadSource).toContain('aria-label="Previous version"');
    expect(threadSource).toContain('aria-label="Next version"');
    expect(threadSource).toContain('[disabled]="!canNavigate(-1)"');
    expect(threadSource).toContain('this.store.navigateBranch(direction)');
    expect(threadSource).toContain('this.store.regenerateAssistant(turn.id)');
    expect(threadSource).toContain('this.store.beginEditMessage(messageId)');
    expect(threadSource).toContain('focusBranchAction(trigger)');
    expect(branchNavigationSource).toContain('index > 0');
    expect(branchNavigationSource).toContain('index < branches.length - 1');
    expect(readFileSync(resolve(sourceRoot, 'branch-edit-focus.ts'), 'utf8')).toContain('document.activeElement === target');
  });

  it('keeps browser branch state opaque and out of durable client storage', () => {
    expect(panelSource).toContain("url.searchParams.set('branch', branchId)");
    expect(panelSource).toContain('window.history.replaceState');
    expect(panelSource).toContain('/^[A-Za-z0-9_-]{1,128}$/u');
    expect(panelSource).not.toMatch(/localStorage|sessionStorage|indexedDB/iu);
  });

  it('uses the generated branch operations with CSRF and idempotency headers', () => {
    expect(apiSource).toContain("this.client.execute('listConversationBranches'");
    expect(apiSource).toContain("this.client.execute('getConversationBranch'");
    expect(apiSource).toContain("this.client.execute('createConversationBranch'");
    expect(apiSource).toContain("this.client.execute('regenerateRun'");
    expect(apiSource).toContain("'X-CSRF-Token': this.csrfToken()");
    expect(apiSource).toContain("'Idempotency-Key': idempotencyKey");
    expect(apiSource).toContain('cursor?: string');
  });

  it('keeps list and action failures recoverable without pretending a list retry fixes them', () => {
    expect(threadSource).toContain('this.store.retryBranchAction()');
    expect(readFileSync(resolve(sourceRoot, 'branch-edit-focus.ts'), 'utf8')).toContain('const isEdit = actionKind === \'edit\';');
    expect(readFileSync(resolve(sourceRoot, 'branch-edit-focus.ts'), 'utf8')).toContain('const succeeded = await retry();');
    expect(readFileSync(resolve(sourceRoot, 'branch-edit-focus.ts'), 'utf8')).toContain('if (isEdit && succeeded) requestFocus();');
    expect(storeSource).toContain('async retryBranchAction(): Promise<boolean>');
    expect(storeSource).toContain("retryActionFor(error, { kind: 'list' })");
    expect(storeSource).toContain("errorAction: { kind: 'edit', messageId }");
    expect(storeSource).toContain("errorAction: { kind: 'regenerate', messageId }");
    expect(storeSource).toContain("retryActionFor(error, { kind: 'select', branchId })");
    expect(storeSource).toContain('page.nextCursor');
    expect(storeSource).toContain('retryActionFor(error, { kind: \'list\' })');
    expect(storeSource).toContain('retryActionFor(error, { kind: \'select\', branchId })');
    expect(storeSource).toContain('isDefinitiveBranchFailure');
    expect(storeSource).toContain('errorAction: null');
  });

  it('refreshes optimistic versions before offering a conflict retry', () => {
    expect(storeSource).toContain("await this.recoverBranchConflict(conversation.id, { kind: 'edit', messageId });");
    expect(storeSource).toContain("await this.recoverBranchConflict(conversation.id, { kind: 'regenerate', messageId });");
    expect(storeSource).toContain('const refreshed = await this.refresh(id);');
    expect(storeSource).toContain('await this.loadBranches(id);');
    expect(storeSource).toContain('latest version is loaded; review your draft and retry the branch action.');
  });

  it('keeps an opaque deep-link branch selected while its list and detail requests race', () => {
    expect(panelSource).toContain('if (!branch.loading) void this.store.selectBranch(requested);');
    expect(storeSource).toContain('const latest = this.find(conversationId);');
    expect(storeSource).toContain('const preferredActiveId = latest?.branch?.activeId ?? conversation.branch?.activeId;');
  });

  it('hydrates only the authorized branch path and preserves source turns', () => {
    expect(storeSource).toContain('fromBranchDetail');
    expect(storeSource).toContain('detail.messages');
    expect(storeSource).toContain('slice(0, Math.max(0');
    expect(storeSource).toContain('activeId: branch.id');
  });

  it('reuses intent keys across ambiguous transport retries and reconciles first', () => {
    expect(storeSource).toContain('const intent = this.branchIntent(conversation.id, {');
    expect(storeSource).toContain('Replay the exact original request after an unknown outcome.');
    expect(storeSource).toContain('intent.version');
    expect(storeSource).toContain('intent.sourceBranchId');
    expect(storeSource).toContain('const reconciled = await this.refresh(conversation.id);');
    expect(storeSource).toContain('unknownBranchOutcomeMessage(reconciled)');
    expect(storeSource).toContain('clearBranchIntent(conversation.id);');
  });

  it('gates send and configuration while branch state is loading without disabling drafting', () => {
    expect(storeSource).toContain('!this.selectedBranch().loading');
    const controlsDisabled = composerSource.match(/readonly controlsDisabled = computed\(\(\) => [^;]+;/u)?.[0] ?? '';
    const boxDisabled = composerSource.match(/readonly boxDisabled = computed\(\(\) => [^;]+;/u)?.[0] ?? '';
    expect(controlsDisabled).toContain('this.store.selectedBranch().loading');
    expect(boxDisabled).not.toBe('');
    expect(boxDisabled).not.toContain('loading');
    expect(composerSource).toContain('[value]="store.draft()"');
    expect(composerSource).toContain('[disabled]="boxDisabled()"');
    expect(composerSource).toContain('[disabled]="controlsDisabled()" (click)="toggleOptions()"');
  });

  it('clears a sent draft only after authoritative acceptance', () => {
    expect(shouldClearComposerDraftAfterAcceptance('Send this once', '', 'Send this once', 'working')).toBe(true);
    expect(shouldClearComposerDraftAfterAcceptance('Keep this after rejection', 'Keep this after rejection', 'Keep this after rejection', 'error')).toBe(false);
    expect(shouldClearComposerDraftAfterAcceptance('Keep this after uncertainty', 'Keep this after uncertainty', 'Keep this after uncertainty', 'interrupted')).toBe(false);
    expect(shouldClearComposerDraftAfterAcceptance('A newer draft', '', 'Submitted draft', 'working')).toBe(false);
  });

  it('rebuilds a retained branch attachment selection from the destination turn across A-to-B-to-A', () => {
    const a = [{ kind: 'image', attachmentId: 'image-a' }] as const;
    const b = [{ kind: 'image', attachmentId: 'image-b' }] as const;
    expect(attachmentSelectionForHydration(true, 'message-a', b, a)).toEqual(a);
    expect(attachmentSelectionForHydration(true, 'message-b', a, b)).toEqual(b);
    expect(attachmentSelectionForHydration(false, 'message-a', b, a)).toEqual(b);
  });

  it('moves focus into the editor and returns it to the Edit action', () => {
    expect(threadSource).toContain(`[id]="'edit-message-' + turn.id" data-branch-edit-trigger`);
    expect(threadSource).toContain('(finished)="editFinished(turn.id, $event)"');
    expect(threadSource).toContain("focusBranchEditTarget({ triggerId: `edit-message-${messageId}`, fallback: 'first-edit-or-toolbar' })");
    expect(editSource).toContain('el?.focus()');
    expect(editSource).toContain("this.finished.emit('cancelled')");
    expect(editSource).toContain("this.finished.emit('saved')");
    expect(editSource).toContain('The current answer stays');
  });

  it('maps branch failures to safe copy and uses a dedicated announcement', () => {
    expect(storeSource).toContain("private branchErrorMessage(error: unknown, action: 'list' | 'select' | 'edit' | 'regenerate' = 'list')");
    expect(storeSource).toContain('You do not have permission to edit this conversation.');
    expect(storeSource).toContain('You do not have permission to regenerate this response.');
    expect(storeSource).toContain('Aura could not complete that branch action.');
    expect(threadSource).toContain('aria-live="polite" aria-atomic="true"');
    expect(threadSource).toContain('role="log" aria-label="Messages" aria-live="off"');
  });

  it('restores navigation and regeneration focus and exposes touch-sized actions', () => {
    expect(readFileSync(resolve(sourceRoot, 'branch-action-focus.ts'), 'utf8')).toContain("document.getElementById(fallbackId)?.focus()");
    expect(threadSource).toContain('(click)="navigate(-1, $event)"');
    expect(threadSource).toContain('(click)="startOver(turn, $event)"');
    expect(threadSource).toContain('queueMicrotask(() => focusBranchAction(trigger))');
    // Version arrows are shared icon buttons (44px on touch); Edit and Try again are shared small buttons on the
    // --control-height-sm token, which the app raises to 44px on touch.
    expect(threadSource).toContain('<button auraIconButton icon="chevron-left" size="sm"');
    expect(threadSource).toContain('<button auraIconButton icon="chevron-right" size="sm"');
    expect(threadSource).toContain('<button auraButton variant="ghost" size="sm" icon="pencil"');
    expect(buttonSource).toContain('@media (pointer: coarse) { :host, :host(.size-sm) { height: 44px; width: 44px; } }');
    expect(buttonSource).toContain('min-height: var(--control-height-sm)');
    expect(editSource).toContain('@media (pointer: coarse) { .file-remove { width: 44px; height: 44px; } }');
  });
});
