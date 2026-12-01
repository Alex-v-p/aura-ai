import { ChangeDetectionStrategy, Component, EventEmitter, Input, OnDestroy, Output, booleanAttribute, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuraToastService, ButtonComponent, IconComponent, TruncateComponent } from '@aura/shared/ui';
import type { TodayMemorySuggestion } from './today-card-models';
import { TODAY_CARD_STYLES } from './today-card-styles';
import { TodayDeferredActions } from './today-deferred-actions';

/**
 * One memory suggestion row (TODAY-05): "Remember "…"?" with Remember / Don't remember.
 * Either choice hides the row and shows a 5 second Undo toast; the output is emitted only
 * when the toast ends without Undo. Renders nothing while hidden.
 */
@Component({
  selector: 'aura-today-memory-suggestion',
  standalone: true,
  imports: [RouterLink, ButtonComponent, IconComponent, TruncateComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (suggestion && !hidden) {
      <div class="li top memory">
        <span class="ico warn"><aura-icon name="brain" [size]="16" /></span>
        <div class="grow">
          <p class="t"><aura-truncate [text]="question" [lines]="2" /></p>
          @if (suggestion.sourceTitle) {
            <p class="s">Aura noticed this in
              @if (suggestion.sourceHref) { <a [routerLink]="suggestion.sourceHref">"{{ suggestion.sourceTitle }}"</a> }
              @else { "{{ suggestion.sourceTitle }}" }
            </p>
          }
          @if (suggestion.error) { <p class="err" role="alert">{{ suggestion.error }}</p> }
          <div class="actions">
            <button auraButton type="button" size="sm" variant="secondary" [disabled]="offline" [attr.title]="offline ? offlineReason : null" (click)="choose('remember')">Remember</button>
            <button auraButton type="button" size="sm" variant="ghost" [disabled]="offline" [attr.title]="offline ? offlineReason : null" (click)="choose('forget')">Don't remember</button>
          </div>
        </div>
      </div>
    }
  `,
  styles: [TODAY_CARD_STYLES, '.memory { border-top: 0; padding: 0; }'],
})
export class TodayMemorySuggestionComponent implements OnDestroy {
  @Input() suggestion: TodayMemorySuggestion | null = null;
  @Input({ transform: booleanAttribute }) offline = false;
  /** Emitted with the suggestion id after the Undo window closed. */
  @Output() readonly remember = new EventEmitter<string>();
  /** Emitted with the suggestion id after the Undo window closed. */
  @Output() readonly dontRemember = new EventEmitter<string>();

  protected readonly offlineReason = "You're offline";
  private readonly deferred = new TodayDeferredActions(inject(AuraToastService));

  get question(): string { return `Remember "${this.suggestion?.text ?? ''}"?`; }

  /** Hidden during the Undo window, and after it until the data side removes it or reports an error. */
  get hidden(): boolean {
    const s = this.suggestion;
    if (!s) return true;
    const state = this.deferred.state(s.id);
    if (state === 'window') return true;
    if (state === 'committed') {
      if (s.error) { queueMicrotask(() => this.deferred.settle(s.id)); return false; }
      return true;
    }
    return false;
  }

  choose(choice: 'remember' | 'forget'): void {
    const s = this.suggestion;
    if (!s) return;
    const message = choice === 'remember' ? `Aura will remember "${s.text}".` : "Got it. Aura won't remember this.";
    this.deferred.start(s.id, message, () => (choice === 'remember' ? this.remember : this.dontRemember).emit(s.id));
  }

  ngOnDestroy(): void { this.deferred.flush(); }
}
