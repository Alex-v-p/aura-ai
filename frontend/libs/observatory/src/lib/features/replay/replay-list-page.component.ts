import { ChangeDetectionStrategy, Component, DestroyRef, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { ConversationList, ConversationSummary } from '@aura/observatory-api-client';
import {
  ButtonComponent, EmptyStateComponent, ErrorStateComponent, IconComponent, PageComponent, PageHeaderComponent, PillComponent,
  SkeletonComponent, StatusMessageComponent,
} from '@aura/shared/ui';
import { OBSERVATORY_GATEWAY, blankInput, type ObservatoryGatewayPort } from '../../observatory-gateway';
import { formatRelativeTime } from '../../ui/obs-format';
import { ObsRefreshService } from '../../ui/obs-refresh';
import {
  REPLAY_PRIVACY_NOTE, chatTimeRange, conversationFailuresLabel, conversationModelsLabel, conversationTurnsLabel, replayLinkLabel,
} from './replay-wording';

/** Chats asked for on the list (the API default). */
export const REPLAY_LIST_LIMIT = 20;

type ListState = 'loading' | 'ready' | 'error';

/**
 * Replay a chat (/more/replay): recent chats from the last 7 days, newest first, each with when
 * it happened, its turns, failures and models, and a Replay link.
 */
@Component({
  selector: 'obs-replay-list-page',
  standalone: true,
  imports: [
    RouterLink, ButtonComponent, EmptyStateComponent, ErrorStateComponent, IconComponent, PageComponent, PageHeaderComponent,
    PillComponent, SkeletonComponent, StatusMessageComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-page>
      <a class="back" routerLink="/more">
        <aura-icon name="chevron-left" [size]="16" />
        <span>More</span>
        <span class="sr-only">: back to the tools</span>
      </a>

      <aura-page-header eyebrow="More" title="Replay a chat"
        description="Pick a chat from the last 7 days to step through it turn by turn." />

      <p class="privacy">
        <aura-icon name="lock" [size]="16" />
        <span>{{ privacyNote }}</span>
      </p>

      @if (state() === 'error' && !list()) {
        <aura-error-state title="We couldn't load recent chats"
          message="The Observatory didn't answer in time. Try again in a moment." [headingLevel]="2" (retry)="load()" />
      } @else if (state() === 'loading' && !list()) {
        <div class="loading" aria-busy="true">
          <span class="sr-only" role="status">Loading recent chats…</span>
          <aura-skeleton variant="card" [count]="3" />
        </div>
      } @else if (list(); as data) {
        @if (state() === 'error') {
          <aura-error-state compact title="Couldn't refresh recent chats"
            message="You're seeing the last version. Nothing was lost." [headingLevel]="2" (retry)="load()" />
        }
        @if (data.partial) {
          <aura-status-message tone="warning" icon="triangle-alert" title="Some chats may be missing">
            We stopped reading early to stay fast. The chats below are real; older ones may not be listed.
          </aura-status-message>
        }
        @if (!data.items.length) {
          <aura-empty-state icon="message-circle" title="No chats in the last 7 days"
            message="Chats show up here once Aura answers something. Only timing and sizes are kept, never the words.">
            <a auraButton routerLink="/health">Go to Health</a>
          </aura-empty-state>
        } @else {
          <h2 class="sr-only">Recent chats</h2>
          <ul class="chats" aria-label="Recent chats, newest first">
            @for (chat of data.items; track chat.conversationId) {
              <li class="chat">
                <div class="when">
                  <span class="time">{{ when(chat) }}</span>
                  <span class="ago">{{ ago(chat.lastAt) }}</span>
                </div>
                <dl class="facts">
                  <div><dt>Turns</dt><dd>{{ turns(chat) }}</dd></div>
                  <div>
                    <dt>Failures</dt>
                    <dd>
                      @if (chat.failedRunCount > 0) {
                        <aura-pill tone="danger">{{ failures(chat) }}</aura-pill>
                      } @else {
                        {{ failures(chat) }}
                      }
                    </dd>
                  </div>
                  <div><dt>Models</dt><dd class="mono">{{ models(chat) }}</dd></div>
                </dl>
                <a auraButton class="replay" icon="play" [routerLink]="['/more/replay', chat.conversationId]"
                  [attr.aria-label]="linkLabel(chat)">Replay</a>
              </li>
            }
          </ul>
          @if (data.items.length >= limit) {
            <p class="limit-note">Showing the {{ limit }} most recent chats from the last 7 days.</p>
          }
        }
      }
    </aura-page>
  `,
  styles: [`
    :host { display: block; }
    p { margin: 0; }
    .back {
      align-items: center; align-self: flex-start; border-radius: var(--r-sm); color: var(--accent-text);
      display: inline-flex; font: var(--text-label); gap: var(--space-1); min-height: 32px; padding: 0 var(--space-1);
      margin-left: calc(-1 * var(--space-1)); text-decoration: none;
    }
    .back:hover { text-decoration: underline; }
    .privacy { align-items: flex-start; color: var(--text-muted); display: flex; font: var(--text-meta); gap: var(--space-2); }
    .privacy aura-icon { margin-top: 2px; }
    .loading { display: grid; gap: var(--space-3); }
    .chats { display: grid; gap: var(--space-3); list-style: none; margin: 0; padding: 0; }
    .chat {
      align-items: center; background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-md);
      display: grid; gap: var(--space-3) var(--space-6); grid-template-columns: minmax(8rem, 12rem) minmax(0, 1fr) auto;
      padding: var(--space-4);
    }
    .when { display: grid; gap: var(--space-1); }
    .time { font: var(--text-label); font-variant-numeric: tabular-nums; }
    .ago { color: var(--text-muted); font: var(--text-meta); }
    .facts { display: grid; gap: var(--space-2) var(--space-6); grid-template-columns: repeat(auto-fit, minmax(7rem, 1fr)); margin: 0; }
    .facts div { min-width: 0; }
    dt { color: var(--text-muted); font: var(--text-meta); }
    dd { font: var(--text-label); margin: var(--space-1) 0 0; overflow-wrap: anywhere; }
    .mono { font-family: var(--font-mono); font-weight: 500; }
    .limit-note { color: var(--text-muted); font: var(--text-meta); }
    @media (max-width: 760px) {
      .back { min-height: 44px; }
      .chat { grid-template-columns: minmax(0, 1fr); }
      .replay { justify-self: start; min-height: 44px; }
    }
  `],
})
export class ObsReplayListPageComponent {
  private readonly gateway = inject(OBSERVATORY_GATEWAY) as ObservatoryGatewayPort;
  private readonly refresh = inject(ObsRefreshService);
  private lastRevision = this.refresh.revision();
  private abort: AbortController | null = null;
  private sequence = 0;

  protected readonly privacyNote = REPLAY_PRIVACY_NOTE;
  readonly state = signal<ListState>('loading');
  readonly list = signal<ConversationList | null>(null);

  constructor() {
    void this.load();
    effect(() => {
      const revision = this.refresh.revision();
      if (revision === this.lastRevision) return;
      this.lastRevision = revision;
      untracked(() => void this.load());
    });
    inject(DestroyRef).onDestroy(() => {
      this.abort?.abort();
      this.sequence += 1;
    });
  }

  /** Loads (or reloads) the last 7 days; the API's default window. Keeps the last list on failure. */
  async load(): Promise<void> {
    this.abort?.abort();
    const controller = new AbortController();
    this.abort = controller;
    const sequence = ++this.sequence;
    this.state.set('loading');
    try {
      const list = await this.gateway.execute(
        'listRecentConversations',
        { ...blankInput('listRecentConversations'), query: { limit: REPLAY_LIST_LIMIT } },
        controller.signal,
      ) as ConversationList;
      if (sequence !== this.sequence) return;
      this.list.set(list);
      this.state.set('ready');
    } catch {
      if (sequence !== this.sequence || controller.signal.aborted) return;
      // A session that ended is handled by the shell (sign-in page); here it reads as a plain error.
      this.state.set('error');
    } finally {
      if (this.abort === controller) this.abort = null;
      if (sequence === this.sequence) this.refresh.settled();
    }
  }

  protected readonly limit = REPLAY_LIST_LIMIT;
  protected when(chat: ConversationSummary): string { return chatTimeRange(chat.firstAt, chat.lastAt); }
  protected ago(at: string): string { return formatRelativeTime(at); }
  protected turns(chat: ConversationSummary): string { return conversationTurnsLabel(chat); }
  protected failures(chat: ConversationSummary): string { return conversationFailuresLabel(chat); }
  protected models(chat: ConversationSummary): string { return conversationModelsLabel(chat); }
  protected linkLabel(chat: ConversationSummary): string { return replayLinkLabel(chat); }
}
