import { AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, EventEmitter, Input, Output, ViewChild, computed, inject, signal } from '@angular/core';
import { ButtonComponent, IconComponent } from '@aura/shared/ui';
import type { AttachmentSelection } from '../../conversation-attachments';
import { ConversationStore, type ConversationTurn } from '../../conversation-store';

/** CHAT-13: edit your message. Saving creates a new version; the current one stays. */
@Component({
  selector: 'aura-chat-message-edit',
  standalone: true,
  imports: [ButtonComponent, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form class="edit" (submit)="save($event)" [attr.aria-busy]="saving()">
      <label class="edit-label" [for]="inputId()">Edit your message</label>
      <textarea #editInput class="edit-input" [id]="inputId()" rows="3" [value]="draft()" [attr.aria-describedby]="hintId()"
        (input)="onInput($event)" (keydown)="keydown($event)"></textarea>
      @if (attachments().length) {
        <ul class="edit-files" aria-label="Files sent with this message">
          @for (item of attachments(); track key(item)) {
            <li class="file-chip">
              <aura-icon [name]="item.kind === 'image' ? 'eye' : 'file-text'" [size]="14" />
              <span class="file-name" [title]="name(item)">{{ name(item) }}</span>
              <button type="button" class="file-remove" [attr.aria-label]="'Remove ' + name(item)" (click)="remove(item)"><aura-icon name="x" [size]="14" /></button>
            </li>
          }
        </ul>
      }
      @if (error(); as message) {
        <p class="edit-error" role="alert">Couldn't create the new answer. Your edit is still here.</p>
      }
      <p class="edit-hint" [id]="hintId()">
        @if (!draft().trim()) { Type a message to get a new answer. }
        @else { Aura will write a new answer from here. The current answer stays: switch between them with the arrows. }
      </p>
      <div class="edit-actions">
        <button auraButton variant="ghost" size="sm" type="button" (click)="cancel()">Cancel</button>
        <button auraButton variant="primary" size="sm" type="submit" [busy]="saving()" [disabled]="saving() || !draft().trim()">
          {{ saving() ? 'Saving…' : canRetry() ? 'Try again' : 'Save and get new answer' }}
        </button>
      </div>
    </form>
  `,
  styles: [`
    :host { display: block; width: 100%; }
    .edit { display: flex; flex-direction: column; gap: var(--space-2); padding: var(--space-3); border: 1px solid var(--control-border); border-radius: var(--r-lg); background: var(--surface); }
    .edit-label { font: var(--text-label); color: var(--text); }
    .edit-input { width: 100%; box-sizing: border-box; min-height: 72px; max-height: calc(1.5em * 12 + 16px); resize: vertical; field-sizing: content; padding: var(--space-2) var(--space-3); border: 1px solid var(--control-border); border-radius: var(--r-sm); background: var(--surface); color: var(--text); font: var(--text-body); line-height: 1.5; }
    .edit-files { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: var(--space-2); }
    .file-chip { display: inline-flex; align-items: center; gap: var(--space-1); max-width: 240px; min-height: 32px; padding: 0 var(--space-1) 0 var(--space-2); border: 1px solid var(--border); border-radius: 999px; font: var(--text-meta); color: var(--text); }
    .file-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .file-remove { display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px; border: 0; border-radius: 999px; background: none; color: var(--text-muted); cursor: pointer; }
    .file-remove:hover { background: var(--surface-subtle); color: var(--text); }
    .edit-hint { margin: 0; font: var(--text-meta); color: var(--text-muted); }
    .edit-error { margin: 0; font: var(--text-meta); color: var(--danger-text); }
    .edit-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: var(--space-2); }
    @media (pointer: coarse) { .file-remove { width: 44px; height: 44px; } }
  `],
})
export class ChatMessageEditComponent implements AfterViewInit {
  // Decorator input/output/query (not signal ones) so the component also works in JIT component tests.
  @Input({ required: true }) set turn(value: ConversationTurn) { this.turnValue.set(value); }
  readonly turnValue = signal<ConversationTurn>({ id: '', role: 'user', text: '' });
  /** Emits after the edit is saved or cancelled, so the thread can move focus back. */
  @Output() readonly finished = new EventEmitter<'saved' | 'cancelled'>();
  readonly store = inject(ConversationStore);
  @ViewChild('editInput') private editInput?: ElementRef<HTMLTextAreaElement>;
  private readonly removed = signal<ReadonlySet<string>>(new Set());

  readonly inputId = computed(() => `edit-${this.turnValue().id}`);
  readonly hintId = computed(() => `edit-${this.turnValue().id}-hint`);
  readonly draft = computed(() => this.store.selectedBranch().editDraft);
  readonly saving = computed(() => this.store.selectedBranch().loading);
  readonly error = computed(() => this.store.selectedBranch().error);
  readonly canRetry = computed(() => this.store.selectedBranch().errorAction?.kind === 'edit');
  readonly attachments = computed(() => this.store.attachmentsForTurn(this.turnValue().id).filter((item) => !this.removed().has(this.key(item))));

  ngAfterViewInit(): void { queueMicrotask(() => { const el = this.editInput?.nativeElement; el?.focus(); el?.setSelectionRange(el.value.length, el.value.length); }); }

  key(item: AttachmentSelection): string { return item.kind === 'document' ? `d:${item.documentId}` : `i:${item.attachmentId}`; }
  name(item: AttachmentSelection): string {
    const id = item.kind === 'document' ? item.documentId : item.attachmentId;
    return this.turnValue().attachments?.find((attachment) => attachment.sourceId === id)?.displayFilename ?? (item.kind === 'image' ? 'Image' : 'File');
  }
  remove(item: AttachmentSelection): void { this.removed.update((set) => new Set([...set, this.key(item)])); }

  onInput(event: Event): void { if (event.target instanceof HTMLTextAreaElement) this.store.updateEditDraft(event.target.value); }

  keydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') { event.preventDefault(); this.cancel(); }
    else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); void this.submit(); }
  }

  save(event: Event): void { event.preventDefault(); void this.submit(); }

  cancel(): void { this.store.cancelEditMessage(); this.finished.emit('cancelled'); }

  private async submit(): Promise<void> {
    if (this.saving() || !this.draft().trim()) return;
    const attachments = this.attachments();
    const ok = this.canRetry() ? await this.store.retryBranchAction(attachments) : await this.store.editAndBranch(attachments);
    if (ok) this.finished.emit('saved');
  }
}
