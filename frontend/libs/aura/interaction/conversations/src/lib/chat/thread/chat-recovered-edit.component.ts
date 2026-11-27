import { ChangeDetectionStrategy, Component, ElementRef, ViewChild, computed, effect, inject, signal, untracked } from '@angular/core';
import { ButtonComponent, StatusMessageComponent } from '@aura/shared/ui';
import { ConversationStore } from '../../conversation-store';

const EXCERPT_LENGTH = 80;

function excerpt(text: string): string {
  const clean = text.replace(/\s+/gu, ' ').trim();
  return clean.length > EXCERPT_LENGTH ? `${clean.slice(0, EXCERPT_LENGTH - 1)}…` : clean;
}

/** CHAT-15: an unsent edit found after a reload. Restore, replace the box, or discard (with inline confirms). */
@Component({
  selector: 'aura-chat-recovered-edit',
  standalone: true,
  imports: [ButtonComponent, StatusMessageComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (recovered(); as text) {
      <aura-status-message tone="warning" icon="info" [title]="title()">
        @switch (confirming()) {
          @case ('replace') {
            <p class="note">“{{ boxExcerpt() }}” will be removed from the box.</p>
            <div class="actions">
              <button #confirmCancel auraButton variant="secondary" size="sm" type="button" (click)="cancelConfirm('replace')">Keep my draft</button>
              <button auraButton variant="primary" size="sm" type="button" (click)="replace()">Replace draft</button>
            </div>
          }
          @case ('discard') {
            <p class="note">It can't be brought back.</p>
            <div class="actions">
              <button #confirmCancel auraButton variant="secondary" size="sm" type="button" (click)="cancelConfirm('discard')">Cancel</button>
              <button auraButton variant="danger" size="sm" type="button" (click)="discard()">Discard edit</button>
            </div>
          }
          @default {
            <p class="note">“{{ editExcerpt() }}” It didn't replace what's in the box now.</p>
            <div class="actions">
              @if (boxHasText()) {
                <button #replaceTrigger auraButton variant="secondary" size="sm" type="button" (click)="ask('replace')">Replace current draft</button>
              } @else {
                <button auraButton variant="primary" size="sm" type="button" (click)="restore()">Restore edit</button>
              }
              <button #discardTrigger auraButton variant="ghost" size="sm" type="button" (click)="ask('discard')">Discard</button>
            </div>
          }
        }
      </aura-status-message>
    }
  `,
  styles: [`
    :host { display: block; }
    .note { margin: 0 0 var(--space-2); font: var(--text-meta); overflow-wrap: anywhere; }
    .actions { display: flex; flex-wrap: wrap; gap: var(--space-2); }
  `],
})
export class ChatRecoveredEditComponent {
  private readonly store = inject(ConversationStore);
  readonly confirming = signal<'replace' | 'discard' | null>(null);
  @ViewChild('confirmCancel', { read: ElementRef }) private confirmCancel?: ElementRef<HTMLButtonElement>;
  @ViewChild('replaceTrigger', { read: ElementRef }) private replaceTrigger?: ElementRef<HTMLButtonElement>;
  @ViewChild('discardTrigger', { read: ElementRef }) private discardTrigger?: ElementRef<HTMLButtonElement>;

  readonly recovered = computed(() => this.store.orphanedEditDraftFor());
  readonly boxHasText = computed(() => this.store.draft().trim().length > 0);
  readonly editExcerpt = computed(() => excerpt(this.recovered() ?? ''));
  readonly boxExcerpt = computed(() => excerpt(this.store.draft()));
  readonly title = computed(() => this.confirming() === 'replace' ? "Replace what's in the box?" : this.confirming() === 'discard' ? 'Discard this edit?' : 'You have an unsent edit from earlier.');

  constructor() {
    // Switching chats drops any half-open confirm.
    effect(() => { this.store.selectedId(); untracked(() => this.confirming.set(null)); });
  }

  ask(kind: 'replace' | 'discard'): void { this.confirming.set(kind); this.focusLater(() => this.confirmCancel); }
  cancelConfirm(kind: 'replace' | 'discard'): void { this.confirming.set(null); this.focusLater(() => kind === 'replace' ? this.replaceTrigger : this.discardTrigger); }
  restore(): void { if (this.store.restoreOrphanedEditDraft(false)) this.confirming.set(null); }
  replace(): void { if (this.store.restoreOrphanedEditDraft(true)) this.confirming.set(null); }
  discard(): void { this.store.dismissOrphanedEditDraft(); this.confirming.set(null); }

  private focusLater(target: () => ElementRef<HTMLButtonElement> | undefined): void {
    setTimeout(() => target()?.nativeElement.focus());
  }
}
