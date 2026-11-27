import { ChangeDetectionStrategy, Component, DestroyRef, Input, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  ButtonComponent, EmptyStateComponent, ErrorStateComponent, IconComponent, PageComponent, PageHeaderComponent, SkeletonComponent,
  StatusMessageComponent,
} from '@aura/shared/ui';
import { formatDurationMs } from '../../observatory-models';
import { formatCost, formatCount, plural } from '../../ui/obs-format';
import { ObsRefreshService } from '../../ui/obs-refresh';
import { ObsReplayPlayerControlsComponent } from './replay-player-controls.component';
import { ObsReplayTimelineComponent } from './replay-timeline.component';
import {
  REPLAY_GAP_TITLE, REPLAY_PARTIAL_TITLE, REPLAY_PRIVACY_NOTE, chatTimeRange, chatWhenTile, offsetText, replayCategoryLabel,
  replayGapNoticeLines, stepDetailLabel, tokensSplitLabel, totalTokens, turnTitle,
} from './replay-wording';
import { ObsReplayStore } from './replay.store';

/** Same breakpoint as the shell's phone layout (bottom bar). */
export const REPLAY_PHONE_QUERY = '(max-width: 760px)';

function phoneQuery(): MediaQueryList | null {
  return typeof matchMedia === 'function' ? matchMedia(REPLAY_PHONE_QUERY) : null;
}

/**
 * Chat replay (/more/replay/:conversationId, optional ?run=<runId>): the player bar and the
 * timeline of one chat, turn by turn. Provides ObsReplayStore, so each visit starts fresh.
 */
@Component({
  selector: 'obs-replay-page',
  standalone: true,
  imports: [
    RouterLink, ButtonComponent, EmptyStateComponent, ErrorStateComponent, IconComponent, PageComponent, PageHeaderComponent,
    SkeletonComponent, StatusMessageComponent, ObsReplayPlayerControlsComponent, ObsReplayTimelineComponent,
  ],
  providers: [ObsReplayStore],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-page>
      @if (store.state() === 'not-found') {
        <section class="not-found" aria-labelledby="replay-not-found-title">
          <aura-icon name="search" [size]="28" />
          <h1 id="replay-not-found-title" tabindex="-1">We can't find this chat</h1>
          <p>It may have been cleaned up, or the link is wrong.</p>
          <div class="actions">
            <a auraButton variant="primary" routerLink="/more/replay">Back to Replay a chat</a>
          </div>
        </section>
      } @else {
        <a class="back" routerLink="/more/replay">
          <aura-icon name="chevron-left" [size]="16" />
          <span>Replay a chat</span>
          <span class="sr-only">: back to the list</span>
        </a>

        <aura-page-header eyebrow="More" title="Chat replay" [description]="subtitle()" headingId="replay-page-title" />

        <p class="privacy">
          <aura-icon name="lock" [size]="16" />
          <span>{{ privacyNote }}</span>
        </p>

        @switch (view()) {
          @case ('error') {
            <aura-error-state
              title="We couldn't load this chat"
              message="The Observatory didn't answer in time. Try again in a moment."
              [headingLevel]="2"
              (retry)="store.retry()"
            />
          }
          @case ('empty') {
            <aura-empty-state icon="message-circle" title="No telemetry for this chat"
              message="Aura knows this chat, but no timings were recorded for it. Telemetry may have been off, or the records were cleaned up.">
              <a auraButton routerLink="/more/replay">Back to Replay a chat</a>
            </aura-empty-state>
          }
          @case ('ready') {
            @if (store.state() === 'error') {
              <aura-error-state compact title="Couldn't refresh this chat"
                message="You're seeing the last version. Nothing was lost." [headingLevel]="2" (retry)="store.retry()" />
            }
            @if (store.replay(); as replay) {
              <dl class="facts" aria-label="This chat in numbers">
                <div><dt>Turns</dt><dd>{{ count(replay.runCount) }}</dd></div>
                @if (when(); as w) {
                  <div class="when"><dt>When</dt><dd>{{ w.time }}<span class="sub">{{ w.date }}</span></dd></div>
                }
                <div><dt>Time answering</dt><dd>{{ replay.totals.durationMs === null ? 'Not recorded' : duration(replay.totals.durationMs) }}</dd></div>
                <div class="tokens"><dt>Tokens</dt><dd>{{ tokens() }}@if (tokenSplit(); as split) {<span class="sub">{{ split }}</span>}</dd></div>
                <div><dt>Cost</dt><dd>{{ cost() }}</dd></div>
                <div><dt>Errors</dt><dd [class.bad]="replay.totals.errorCount > 0">{{ replay.totals.errorCount === 0 ? 'None' : count(replay.totals.errorCount) }}</dd></div>
              </dl>
            }

            @if (store.startRunMissing()) {
              <aura-status-message tone="info" title="That turn isn't in this chat">
                The replay starts at the first turn instead.
              </aura-status-message>
            }

            @if (gapLines().length || partial()) {
              <aura-status-message tone="warning" icon="triangle-alert" [title]="partialTitle">
                <ul class="gap-list">
                  @for (line of gapLines(); track line) {
                    <li>{{ line }}</li>
                  }
                  @if (!gapLines().length) {
                    <li>Some records were left out while reading this chat. Everything shown was recorded.</li>
                  }
                </ul>
              </aura-status-message>
            }

            <!-- The bar comes before the timeline on wide screens and after it on phones (where it
                 sticks to the bottom), so the tab order always matches what you see. -->
            @if (!phone()) {
              <div class="player-bar" data-testid="replay-player-bar">
                <obs-replay-player-controls [announcement]="announcement()" />
              </div>
            }

            <obs-replay-timeline
              [items]="store.items()"
              [currentIndex]="store.currentIndex()"
              [currency]="store.replay()?.totals.currency ?? 'USD'"
              [canLoadMore]="store.canLoadMore()"
              [loadingMore]="store.loadingMore()"
              [totalTurns]="store.replay()?.runCount ?? 0"
              (selectItem)="store.goTo($event)"
              (loadMore)="store.loadMore()"
            />

            @if (store.state() === 'ready' && store.error() && !store.loadingMore()) {
              <aura-error-state compact title="Couldn't load more turns"
                message="The turns above are still here. Nothing was lost." [headingLevel]="2" (retry)="store.retry()" />
            }

            @if (phone()) {
              <div class="player-bar" data-testid="replay-player-bar">
                <obs-replay-player-controls [announcement]="announcement()" />
              </div>
            }

            @if (store.replay(); as replay) {
              <details class="tech">
                <summary>Show technical details</summary>
                <p>Chat ID <code>{{ replay.conversationId }}</code> · {{ runsFound(replay.runCount) }} · capture policy <code>{{ replay.capturePolicy }}</code>.</p>
                <p>Each step is one record Aura sent the Observatory. Step names come from the part of Aura that sent it, for example <code>aura.runtime.tool_execution</code>.</p>
              </details>
            }
          }
          @default {
            <div class="loading" aria-busy="true">
              <span class="sr-only" role="status">Loading this chat…</span>
              <aura-skeleton variant="text" [count]="2" />
              <aura-skeleton variant="card" />
              <aura-skeleton variant="card" />
            </div>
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
    .facts { display: grid; gap: var(--space-3) var(--space-6); grid-template-columns: repeat(auto-fit, minmax(8rem, 1fr)); margin: 0; }
    .facts div { min-width: 0; }
    dt { color: var(--text-muted); font: var(--text-meta); }
    dd { font: var(--text-label); font-variant-numeric: tabular-nums; margin: var(--space-1) 0 0; overflow-wrap: anywhere; }
    dd.bad { color: var(--danger-text); }
    dd .sub { color: var(--text-muted); display: block; font: var(--text-meta); }
    .tech { color: var(--text-muted); display: grid; font: var(--text-meta); gap: var(--space-2); }
    .tech summary { cursor: pointer; min-height: 24px; }
    .tech code { font-family: var(--font-mono); overflow-wrap: anywhere; }
    .gap-list { margin: 0; padding-left: var(--space-6); }
    .gap-list li + li { margin-top: var(--space-1); }
    .player-bar { position: sticky; top: var(--space-2); z-index: 5; }
    .loading { display: grid; gap: var(--space-4); }
    .not-found {
      align-items: center; color: var(--text-muted); display: flex; flex-direction: column; gap: var(--space-3);
      margin: var(--space-12) auto; max-width: 32rem; text-align: center;
    }
    .not-found h1 { color: var(--text); font: var(--text-page-title); margin: 0; }
    .not-found .actions { display: flex; flex-wrap: wrap; gap: var(--space-3); justify-content: center; margin-top: var(--space-2); }
    @media (max-width: 760px) {
      .back { min-height: 44px; }
      /* Phones: the player sits just above the fixed bottom bar (64px) and stays in reach. */
      .player-bar {
        bottom: calc(64px + env(safe-area-inset-bottom) + var(--space-2)); box-shadow: var(--shadow-md); top: auto;
        border-radius: var(--r-md);
      }
      .not-found { margin: var(--space-8) auto; }
    }
  `],
})
export class ObsReplayPageComponent {
  protected readonly store = inject(ObsReplayStore);
  private readonly refresh = inject(ObsRefreshService);
  private lastRevision = this.refresh.revision();

  readonly conversationIdValue = signal<string | null>(null);
  readonly runValue = signal<string | null>(null);
  /** Route param and `?run=` (withComponentInputBinding). Decorator inputs: the vitest JIT setup only sees decorator metadata. */
  @Input() set conversationId(value: string | null | undefined) { this.conversationIdValue.set(value ?? null); }
  @Input() set run(value: string | null | undefined) { this.runValue.set(value || null); }

  protected readonly privacyNote = REPLAY_PRIVACY_NOTE;
  protected readonly partialTitle = REPLAY_PARTIAL_TITLE;

  /** "A chat from 26 Nov, 10:38 to 10:51 · 6 turns · llama3.1:8b, qwen3:8b". */
  protected readonly subtitle = computed(() => {
    const replay = this.store.replay();
    if (!replay || this.view() !== 'ready') return 'Step through one chat turn by turn, with timing, tokens and cost.';
    const parts = [plural(replay.runCount, 'turn')];
    const models = [...new Set(this.store.runs().map((run) => run.model).filter((model): model is string => Boolean(model)))];
    if (models.length) parts.push(models.join(', '));
    const when = replay.firstAt || replay.lastAt ? `A chat from ${chatTimeRange(replay.firstAt, replay.lastAt)} · ` : '';
    return `${when}${parts.join(' · ')}`;
  });

  /** Keeps the loaded timeline on screen while a refresh runs or fails. */
  protected readonly view = computed(() => {
    const state = this.store.state();
    return (state === 'loading' || state === 'error') && this.store.items().length ? 'ready' : state;
  });

  protected readonly partial = computed(() => Boolean(this.store.replay()?.partial) || this.store.runs().some((run) => run.partial));
  protected readonly gapLines = computed(() => replayGapNoticeLines(this.store.replay()?.gaps ?? [], this.store.runs()));

  protected readonly tokens = computed(() => {
    const totals = this.store.replay()?.totals;
    const total = totals ? totalTokens(totals.inputTokens, totals.outputTokens) : null;
    return total === null ? 'Not recorded' : formatCount(total);
  });
  protected readonly cost = computed(() => {
    const totals = this.store.replay()?.totals;
    return totals ? formatCost(totals.cost, totals.currency) : 'Not tracked yet';
  });

  /** Read out by the player when the current item changes: "Turn 2, used a tool: picked a tool, 1.80 s in." */
  protected readonly announcement = computed(() => {
    const item = this.store.current();
    if (!item) return '';
    const turn = item.turn !== null ? turnTitle({ turn: item.turn }) : 'Chat';
    if (item.kind === 'turn') return `${turn} started.${item.isError ? ' This turn failed.' : ''}`;
    if (item.kind === 'gap' || !item.step) return `${turn}: ${REPLAY_GAP_TITLE}.`;
    const lower = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);
    const detail = stepDetailLabel(item.step);
    const offset = offsetText(item.step.offsetMs);
    const parts = [detail ? lower(detail) : null, offset ? `${offset.slice(1)} in` : null, item.isError ? 'failed' : null].filter(Boolean);
    return `${turn}, ${lower(replayCategoryLabel(item.category))}${parts.length ? `: ${parts.join(', ')}` : ''}.`;
  });

  /** The When tile ("10:38 – 10:51" over "Thu 26 Nov"). */
  protected readonly when = computed(() => {
    const replay = this.store.replay();
    return replay ? chatWhenTile(replay.firstAt, replay.lastAt) : null;
  });
  /** "6,696 in · 1,284 out" under the Tokens tile. */
  protected readonly tokenSplit = computed(() => {
    const totals = this.store.replay()?.totals;
    return totals ? tokensSplitLabel(totals.inputTokens, totals.outputTokens) : null;
  });

  /** Phone layout: the player follows the timeline and sticks above the bottom bar. */
  protected readonly phone = signal(phoneQuery()?.matches ?? false);

  constructor() {
    effect(() => {
      const id = this.conversationIdValue();
      const run = this.runValue();
      untracked(() => {
        if (!id) return;
        void this.store.load(id, run).finally(() => this.refresh.settled());
      });
    });
    // Header Refresh reloads this chat and keeps the player on the same turn.
    effect(() => {
      const revision = this.refresh.revision();
      if (revision === this.lastRevision) return;
      this.lastRevision = revision;
      untracked(() => {
        const id = this.conversationIdValue();
        if (!id) { this.refresh.settled(); return; }
        void this.store.load(id, this.store.current()?.runId ?? this.runValue()).finally(() => this.refresh.settled());
      });
    });
    const query = phoneQuery();
    const onChange = (event: MediaQueryListEvent) => this.phone.set(event.matches);
    query?.addEventListener?.('change', onChange);
    inject(DestroyRef).onDestroy(() => {
      query?.removeEventListener?.('change', onChange);
      this.store.dispose();
    });
  }

  protected count(value: number): string { return formatCount(value); }
  protected runsFound(value: number): string { return `${plural(value, 'run')} found`; }
  protected duration(value: number): string { return formatDurationMs(value); }
}
