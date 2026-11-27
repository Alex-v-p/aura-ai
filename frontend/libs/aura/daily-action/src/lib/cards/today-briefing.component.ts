import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { BadgeComponent, ButtonComponent, CardComponent, ErrorStateComponent, LoadingStateComponent, PillComponent, TruncateComponent } from '@aura/shared/ui';
import type { TodayBriefing, TodaySectionStatus } from './today-card-models';
import { TODAY_CARD_STYLES } from './today-card-styles';

/** Morning briefing card (TODAY-11): today's edition, set-up prompt, not yet delivered, or didn't arrive. */
@Component({
  selector: 'aura-today-briefing',
  standalone: true,
  imports: [RouterLink, BadgeComponent, ButtonComponent, CardComponent, ErrorStateComponent, LoadingStateComponent, PillComponent, TruncateComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-card variant="flat" padding="sm">
      <section class="sec side brief" aria-labelledby="today-briefing-h">
        <div class="head">
          <h2 id="today-briefing-h" class="card-title">Morning briefing</h2>
          <aura-badge kind="new" />
          @if (status === 'ready' && briefing?.state === 'failed') { <aura-pill tone="danger">Didn't arrive</aura-pill> }
        </div>
        @if (status === 'loading') {
          <aura-loading-state label="Loading your briefing" skeleton="text" [count]="2" />
        } @else if (status === 'error') {
          <aura-error-state compact [headingLevel]="3" title="We couldn't load your briefing" message="Your briefings still arrive as planned." (retry)="retry.emit()" />
        } @else {
          @switch (briefing?.state ?? 'none') {
            @case ('delivered') {
              <aura-truncate class="s" [text]="text" [lines]="2" />
              <a class="sec-link" [routerLink]="href">Read today's briefing</a>
            }
            @case ('scheduled') {
              <p class="s">{{ text }}</p>
              <a class="sec-link" [routerLink]="href">Change briefing</a>
            }
            @case ('failed') {
              <p class="s">{{ text }}</p>
              <a class="sec-link" [routerLink]="href">See what happened</a>
            }
            @default {
              <p class="s">Get a short summary of your day every morning: calendar, reminders and the files you pick.</p>
              <div><a auraButton size="sm" icon="plus" routerLink="/briefings/new">Set up a briefing</a></div>
            }
          }
        }
      </section>
    </aura-card>
  `,
  styles: [TODAY_CARD_STYLES, `
    .brief { gap: var(--space-2); }
    .head { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-2); }
    .card-title { font: var(--text-card-title); margin: 0; }
    aura-truncate.s { color: var(--text-muted); }
  `],
})
export class TodayBriefingComponent {
  @Input() status: TodaySectionStatus = 'loading';
  @Input() briefing: TodayBriefing | null = null;
  @Output() readonly retry = new EventEmitter<void>();

  get text(): string {
    const b = this.briefing;
    if (!b) return '';
    if (b.state === 'delivered') return b.summary;
    if (b.state === 'scheduled') return b.message;
    if (b.state === 'failed') return b.reason;
    return '';
  }

  get href(): string { const b = this.briefing; return b && b.state !== 'none' ? b.href : '/briefings'; }
}
