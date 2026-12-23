import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ButtonComponent, EmptyStateComponent, ErrorStateComponent, IconComponent, LoadingStateComponent, PillComponent, type AuraPillTone } from '@aura/shared/ui';
import type { TodayRecentItem, TodaySectionStatus } from './today-card-models';
import { TODAY_CARD_STYLES } from './today-card-styles';

const STATUS: Record<NonNullable<TodayRecentItem['status']>, { label: string; tone: AuraPillTone }> = {
  answering: { label: 'Answering', tone: 'info' },
  'needs-you': { label: 'Needs you', tone: 'warning' },
  stopped: { label: 'Stopped', tone: 'danger' },
};

/** "Pick up where you left off" (TODAY-09): up to 4 recent chats and research, newest first. */
@Component({
  selector: 'aura-today-pick-up',
  standalone: true,
  imports: [RouterLink, ButtonComponent, EmptyStateComponent, ErrorStateComponent, IconComponent, LoadingStateComponent, PillComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="sec" aria-labelledby="today-pick-up-h">
      <div class="sec-h">
        <h2 id="today-pick-up-h">Pick up where you left off</h2>
        <a class="sec-link" routerLink="/conversation" [queryParams]="{ view: 'all' }">All chats</a>
      </div>
      @if (status === 'loading') {
        <aura-loading-state label="Loading your recent chats" skeleton="card" [count]="2" />
      } @else if (status === 'error') {
        <aura-error-state compact [headingLevel]="3" title="We couldn't load your recent chats" message="Your chats are safe. You can still open them from Chats." (retry)="retry.emit()" />
      } @else if (!items.length) {
        <aura-empty-state icon="message-circle" [headingLevel]="3" title="Start a chat" message="Ask Aura anything. Your recent chats and research show up here.">
          <button auraButton type="button" size="sm" icon="plus" (click)="newChat.emit()">New chat</button>
        </aura-empty-state>
      } @else {
        <ul class="grid" role="list">
          @for (item of shown; track item.kind + item.id) {
            <li>
              <a class="aura-card interactive recent" [routerLink]="item.href">
                <span class="ico" [class.accent]="item.kind === 'chat'" [class.info]="item.kind === 'research'">
                  <aura-icon [name]="item.kind === 'chat' ? 'message-circle' : 'search'" [size]="16" />
                </span>
                <span class="grow">
                  <span class="t aura-truncate" [attr.title]="item.title">{{ item.title }}</span>
                  <span class="s">{{ item.kind === 'chat' ? 'Chat' : 'Research' }} · {{ item.detail }}</span>
                </span>
                @if (item.status) { <aura-pill [tone]="pill(item).tone">{{ pill(item).label }}</aura-pill> }
              </a>
            </li>
          }
        </ul>
      }
    </section>
  `,
  styles: [TODAY_CARD_STYLES, `
    .grid { display: grid; gap: var(--space-3); grid-template-columns: repeat(auto-fill, minmax(min(100%, 240px), 1fr)); list-style: none; margin: 0; padding: 0; }
    .recent { align-items: center; color: var(--text); display: flex; gap: var(--space-3); min-height: 64px; padding: var(--space-4); text-decoration: none; }
    .recent:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
    .recent .t { display: block; }
  `],
})
export class TodayPickUpComponent {
  @Input() status: TodaySectionStatus = 'loading';
  @Input() items: readonly TodayRecentItem[] = [];
  @Output() readonly retry = new EventEmitter<void>();
  @Output() readonly newChat = new EventEmitter<void>();

  get shown(): readonly TodayRecentItem[] { return this.items.slice(0, 4); }
  pill(item: TodayRecentItem): { label: string; tone: AuraPillTone } { return STATUS[item.status ?? 'answering']; }
}
