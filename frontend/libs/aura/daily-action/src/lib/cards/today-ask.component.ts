import { ChangeDetectionStrategy, Component, ElementRef, EventEmitter, Input, Output, ViewChild, booleanAttribute, signal } from '@angular/core';
import { ButtonComponent, ErrorStateComponent, IconButtonComponent, IconComponent } from '@aura/shared/ui';
import type { TodayAskError, TodayAskRequest } from './today-card-models';
import { TODAY_CARD_STYLES } from './today-card-styles';

let nextId = 0;
const MAX_LINES = 4;

/**
 * Ask box (TODAY-02): a question, an optional Research mode ("Start research") and attached
 * files. Enter sends, Shift+Enter adds a line; the box grows to 4 lines, then scrolls.
 * Ask is the page's one primary button and stays disabled until there is text.
 * The draft is kept when sending fails; call `reset()` after a successful start if the page stays.
 */
@Component({
  selector: 'aura-today-ask',
  standalone: true,
  imports: [ButtonComponent, ErrorStateComponent, IconButtonComponent, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form class="ask" aria-label="Ask Aura" (submit)="submit($event)">
      <div class="box">
        <label class="sr-only" [for]="inputId">Ask Aura anything</label>
        <textarea #box class="field" rows="1" [id]="inputId" [value]="text()" [placeholder]="placeholder"
          [attr.aria-describedby]="describedBy" (input)="onInput($event)" (keydown.enter)="onEnter($event)"></textarea>
        <div class="tools">
          <input #files type="file" multiple hidden (change)="addFiles($event)" />
          <button auraIconButton type="button" icon="paperclip" size="sm" aria-label="Attach a file" title="Attach a file" (click)="files.click()"></button>
          <button auraButton type="button" variant="ghost" size="sm" icon="search" [attr.aria-pressed]="research()" (click)="research.set(!research())">{{ research() ? 'Research on' : 'Research' }}</button>
          <button auraButton type="submit" variant="primary" size="sm" [disabled]="!canAsk" [busy]="busy"
            [attr.title]="isOffline ? offlineReason : null">{{ research() ? 'Start research' : 'Ask' }}</button>
        </div>
      </div>
      @if (attached().length) {
        <ul class="files" role="list" aria-label="Attached files">
          @for (file of attached(); track $index) {
            <li class="file"><aura-icon name="file-text" [size]="16" /><span class="aura-truncate name" [attr.title]="file.name">{{ file.name }}</span>
              <button auraIconButton type="button" icon="x" size="sm" [attr.aria-label]="'Remove ' + file.name" (click)="removeFile($index)"></button></li>
          }
        </ul>
      }
      @if (research()) {
        <p class="s" [id]="inputId + '-hint'">Standard research: about 5 minutes, around 10 sources. Pick Quick or Deep in Library › Research.</p>
      }
      @if (isOffline) {
        <p class="s" [id]="inputId + '-offline'" role="status">You're offline. Your question will stay here until you're back.</p>
      } @else if (error === 'failed') {
        <aura-error-state compact [headingLevel]="3" title="We couldn't start the chat" message="Your question is still here. Check your connection and try again." (retry)="send()" />
      }
    </form>
  `,
  styles: [TODAY_CARD_STYLES, `
    .ask { display: flex; flex-direction: column; gap: var(--space-2); }
    .box { align-items: flex-end; background: var(--surface); border: 1px solid var(--control-border); border-radius: var(--r-lg); box-shadow: var(--shadow-sm); display: flex; flex-wrap: wrap; gap: var(--space-2); padding: var(--space-2) var(--space-2) var(--space-2) var(--space-4); }
    .box:focus-within { border-color: var(--focus); box-shadow: 0 0 0 1px var(--focus); }
    .field { background: transparent; border: 0; box-sizing: border-box; color: var(--text); flex: 1 1 240px; font: var(--text-body); line-height: 1.5; max-height: calc(1.5em * ${MAX_LINES} + 12px); min-height: var(--control-height-sm); min-width: 0; outline: none; overflow-y: auto; padding: 6px 0; resize: none; }
    .field::placeholder { color: var(--text-muted); }
    .tools { align-items: center; display: flex; flex: 0 0 auto; gap: var(--space-1); margin-left: auto; }
    .files { display: flex; flex-wrap: wrap; gap: var(--space-2); list-style: none; margin: 0; padding: 0; }
    .file { align-items: center; background: var(--surface-subtle); border: 1px solid var(--border); border-radius: 999px; display: inline-flex; font: var(--text-meta); gap: 6px; max-width: 100%; padding: 0 4px 0 10px; }
    .file .name { max-width: 220px; min-width: 0; }
    @media (max-width: 760px) { .field { flex-basis: 100%; } }
  `],
})
export class TodayAskComponent {
  @Input() placeholder = 'Ask Aura anything, or start research…';
  /** Sending in progress (Ask shows a spinner). */
  @Input({ transform: booleanAttribute }) busy = false;
  /** 'failed' keeps the draft with Try again; 'offline' disables Ask with the reason. */
  @Input() error: TodayAskError = null;
  @Input({ transform: booleanAttribute }) offline = false;
  @Output() readonly ask = new EventEmitter<TodayAskRequest>();

  @ViewChild('box') private box?: ElementRef<HTMLTextAreaElement>;
  protected readonly inputId = `today-ask-${++nextId}`;
  protected readonly offlineReason = "You're offline";
  readonly text = signal('');
  readonly research = signal(false);
  readonly attached = signal<readonly File[]>([]);

  get isOffline(): boolean { return this.offline || this.error === 'offline'; }
  get canAsk(): boolean { return this.text().trim().length > 0 && !this.busy && !this.isOffline; }
  get describedBy(): string | null {
    const ids = [this.research() ? `${this.inputId}-hint` : '', this.isOffline ? `${this.inputId}-offline` : ''].filter(Boolean);
    return ids.length ? ids.join(' ') : null;
  }

  onInput(event: Event): void {
    const el = event.target as HTMLTextAreaElement;
    this.text.set(el.value);
    this.grow(el);
  }

  onEnter(event: Event): void {
    const key = event as KeyboardEvent;
    if (key.shiftKey || key.isComposing) return;
    event.preventDefault();
    this.send();
  }

  submit(event: Event): void { event.preventDefault(); this.send(); }

  send(): void {
    if (!this.canAsk) return;
    this.ask.emit({ text: this.text().trim(), research: this.research(), files: [...this.attached()] });
  }

  addFiles(event: Event): void {
    const input = event.target as HTMLInputElement;
    const picked = Array.from(input.files ?? []);
    if (picked.length) this.attached.update((files) => [...files, ...picked]);
    input.value = '';
  }

  removeFile(index: number): void { this.attached.update((files) => files.filter((_, i) => i !== index)); }

  /** Clears the draft, files and Research mode. */
  reset(): void {
    this.text.set('');
    this.attached.set([]);
    this.research.set(false);
    if (this.box) { this.box.nativeElement.value = ''; this.grow(this.box.nativeElement); }
  }

  private grow(el: HTMLTextAreaElement): void {
    el.style.height = 'auto';
    if (el.scrollHeight) el.style.height = `${el.scrollHeight}px`;
  }
}
