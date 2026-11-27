import {
  ChangeDetectionStrategy, Component, ElementRef, EventEmitter, Injector, Input, Output, afterNextRender, computed, effect, inject,
  signal, untracked,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { ButtonComponent, PillComponent } from '@aura/shared/ui';
import type { ReplayItem } from './replay.models';
import { ObsReplayStepRowComponent } from './replay-step-row.component';
import { replayStatusTone, replayStatusWord, showMoreStepsLabel, turnFacts, turnTitle } from './replay-wording';
import { formatCount } from '../../ui/obs-format';

/** Turns with more steps than this show the first ones and "Show N more steps". */
export const REPLAY_VISIBLE_STEPS = 20;

export interface ReplayTurnGroup {
  readonly runId: string;
  readonly turn: ReplayItem;
  /** Gap items first, then steps, as flattenReplay orders them. */
  readonly rows: ReadonlyArray<ReplayItem>;
  /** Step rows beyond REPLAY_VISIBLE_STEPS while the turn is collapsed. */
  readonly hidden: number;
  readonly expanded: boolean;
}

/** Groups the flat items by turn; rows past the step limit are cut unless the turn is open. */
export function groupReplayItems(
  items: ReadonlyArray<ReplayItem>,
  expandedRuns: ReadonlySet<string>,
  currentIndex: number,
  limit: number = REPLAY_VISIBLE_STEPS,
): ReplayTurnGroup[] {
  const groups: { runId: string; turn: ReplayItem; rows: ReplayItem[] }[] = [];
  for (const item of items) {
    if (item.kind === 'turn' && item.runId) groups.push({ runId: item.runId, turn: item, rows: [] });
    else groups[groups.length - 1]?.rows.push(item);
  }
  return groups.map((group) => {
    let steps = 0;
    const cut = group.rows.findIndex((row) => row.kind === 'step' && ++steps > limit);
    const current = group.rows.findIndex((row) => row.index === currentIndex);
    // The player may land on a hidden step: open its turn rather than highlight nothing.
    const expanded = cut < 0 || expandedRuns.has(group.runId) || current >= cut;
    const visible = expanded ? group.rows : group.rows.slice(0, cut);
    return { runId: group.runId, turn: group.turn, rows: visible, hidden: group.rows.length - visible.length, expanded };
  });
}

function prefersReducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * The replay timeline: one group per turn (time, length, model, tokens, cost, status) with its
 * gaps and steps. Highlights the player's current item with `aria-current="step"` and scrolls it
 * into view (instantly under reduced motion). Presentational: the page feeds it the store's state.
 */
@Component({
  selector: 'obs-replay-timeline',
  standalone: true,
  imports: [RouterLink, ButtonComponent, PillComponent, ObsReplayStepRowComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h2 class="timeline-title" id="replay-timeline-title">Turn by turn</h2>
    <ol class="turns" aria-labelledby="replay-timeline-title">
      @for (group of groups(); track group.runId) {
        <li class="turn">
          <div class="turn-head" [attr.data-index]="group.turn.index" [class.current]="group.turn.index === currentIndexValue()"
            [class.error]="group.turn.isError" [attr.aria-current]="group.turn.index === currentIndexValue() ? 'step' : null">
            @if (group.turn.run; as run) {
              <div class="turn-title">
                <h3 [id]="'replay-turn-' + group.runId">
                  <button type="button" class="turn-name" (click)="selectItem.emit(group.turn.index)">{{ title(group.turn) }}</button>
                </h3>
                @if (group.turn.index === currentIndexValue()) {<span class="now">Now</span>}
                <aura-pill [tone]="tone(run.status)">{{ statusWord(run.status) }}</aura-pill>
                @if (run.partial) {
                  <aura-pill tone="warning" [dot]="false">Partly recorded</aura-pill>
                }
              </div>
              @if (facts(group.turn).length) {
                <p class="turn-facts">
                  @for (fact of facts(group.turn); track $index) {
                    @if ($index > 0) {<span aria-hidden="true"> · </span>}<span>{{ fact }}</span>
                  }
                </p>
              }
              @if (run.failure; as failure) {
                <p class="turn-failure">{{ failure.errorSummary }}</p>
              }
              <p class="turn-links">
                <a [routerLink]="['/problems', group.runId]">Open run<span class="sr-only"> for {{ title(group.turn) }}</span></a>
              </p>
            }
          </div>

          @if (group.rows.length) {
            <ol class="steps" [attr.aria-label]="'Steps in ' + title(group.turn)">
              @for (row of group.rows; track row.key) {
                <li class="step" [attr.data-index]="row.index" [class.current]="row.index === currentIndexValue()"
                  [class.error]="row.isError" [attr.aria-current]="row.index === currentIndexValue() ? 'step' : null">
                  <obs-replay-step-row [item]="row" [current]="row.index === currentIndexValue()" (selectRow)="selectItem.emit($event)" />
                </li>
              }
            </ol>
          }
          @if (group.turn.run && group.turn.run.steps.length === 0) {
            <p class="no-steps">No steps were recorded for this turn.</p>
          }

          @if (group.hidden > 0) {
            <button auraButton type="button" size="sm" variant="ghost" icon="chevron-down" class="more-steps"
              [attr.aria-label]="moreStepsLabel(group.hidden) + ' in ' + title(group.turn)"
              (click)="expand(group.runId)">{{ moreStepsLabel(group.hidden) }}</button>
          }
        </li>
      }
    </ol>

    @if (canLoadMoreValue() || loadedTurns() < totalTurnsValue()) {
      <div class="load-more">
        <span class="count" aria-live="polite" aria-atomic="true">{{ countText() }}</span>
        @if (canLoadMoreValue()) {
          <button auraButton type="button" variant="secondary" size="sm" [busy]="loadingMoreValue()"
            [attr.aria-disabled]="loadingMoreValue() ? 'true' : null"
            (click)="loadingMoreValue() || loadMore.emit()">{{ loadingMoreValue() ? 'Loading more turns…' : 'Load more turns' }}</button>
        }
      </div>
    }
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    ol { list-style: none; margin: 0; padding: 0; }
    p, h2, h3 { margin: 0; }
    .timeline-title { font: var(--text-section); margin-bottom: var(--space-3); }
    .turns { display: grid; gap: var(--space-4); }
    .now {
      background: var(--accent); border-radius: 999px; color: var(--on-accent); font: var(--text-meta); font-weight: 700;
      line-height: 18px; padding: 0 var(--space-2);
    }
    .turn { background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-md); min-width: 0; overflow: hidden; }
    .turn-head {
      background: var(--surface-subtle); border-bottom: 1px solid var(--border); display: grid; gap: var(--space-1);
      padding: var(--space-3) var(--space-4); scroll-margin: var(--space-16);
    }
    .turn-head.error { box-shadow: inset 4px 0 0 var(--danger-text); }
    .turn-title { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-3); }
    h3 { font: var(--text-card-title); }
    .turn-name {
      background: none; border: 0; border-radius: var(--r-sm); color: var(--text); cursor: pointer; font: inherit;
      margin: 0 calc(-1 * var(--space-1)); min-height: 24px; padding: 0 var(--space-1);
    }
    .turn-name:hover { color: var(--accent-text); text-decoration: underline; }
    .turn-facts { color: var(--text-muted); font: var(--text-meta); font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
    .turn-failure { color: var(--danger-text); font: var(--text-meta); }
    .turn-links { font: var(--text-meta); }
    .turn-links a { align-items: center; color: var(--accent-text); display: inline-flex; min-height: 24px; }
    .steps { display: grid; padding: var(--space-2) 0; }
    .step { padding: var(--space-2) var(--space-4); position: relative; scroll-margin: var(--space-16); }
    .step::before { background: var(--border); bottom: 0; content: ''; left: calc(var(--space-4) + 11px); position: absolute; top: 0; width: 2px; }
    .step:first-child::before { top: calc(var(--space-2) + 12px); }
    .step:last-child::before { bottom: calc(100% - var(--space-2) - 12px); }
    .step:only-child::before { display: none; }
    .current { background: var(--accent-subtle); box-shadow: inset 4px 0 0 var(--accent); }
    .turn-head.current.error, .step.current.error { box-shadow: inset 4px 0 0 var(--danger-text); }
    .no-steps { color: var(--text-muted); font: var(--text-meta); padding: var(--space-3) var(--space-4); }
    .more-steps { margin: 0 var(--space-4) var(--space-3); }
    .load-more { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-4); justify-content: space-between; padding: var(--space-3) 0; }
    .count { color: var(--text-muted); font: var(--text-meta); font-variant-numeric: tabular-nums; }
    @media (max-width: 760px) {
      .turn-name, .turn-links a { min-height: 44px; }
      /* Keep the focused or current row clear of the sticky player and the bottom bar. */
      .turn-head, .step { scroll-margin-bottom: 14rem; }
      .turn :is(a, button) { scroll-margin-bottom: 14rem; }
    }
    @media (forced-colors: active) { .current { outline: 2px solid Highlight; outline-offset: -2px; } .now { border: 1px solid CanvasText; } }
  `],
})
export class ObsReplayTimelineComponent {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);

  readonly itemsValue = signal<ReadonlyArray<ReplayItem>>([]);
  readonly currentIndexValue = signal(-1);
  readonly currencyValue = signal('USD');
  readonly canLoadMoreValue = signal(false);
  readonly loadingMoreValue = signal(false);
  readonly totalTurnsValue = signal(0);
  private readonly expandedRuns = signal<ReadonlySet<string>>(new Set());

  // Decorator inputs: the vitest JIT setup only sees decorator metadata.
  @Input() set items(value: ReadonlyArray<ReplayItem> | null | undefined) { this.itemsValue.set(value ?? []); }
  @Input() set currentIndex(value: number | null | undefined) { this.currentIndexValue.set(value ?? -1); }
  @Input() set currency(value: string | null | undefined) { this.currencyValue.set(value || 'USD'); }
  @Input() set canLoadMore(value: boolean | null | undefined) { this.canLoadMoreValue.set(Boolean(value)); }
  @Input() set loadingMore(value: boolean | null | undefined) { this.loadingMoreValue.set(Boolean(value)); }
  /** Turns in the whole chat (all pages). */
  @Input() set totalTurns(value: number | null | undefined) { this.totalTurnsValue.set(value ?? 0); }

  @Output() readonly selectItem = new EventEmitter<number>();
  @Output() readonly loadMore = new EventEmitter<void>();

  protected readonly groups = computed(() => groupReplayItems(this.itemsValue(), this.expandedRuns(), this.currentIndexValue()));
  protected readonly loadedTurns = computed(() => this.groups().length);
  protected readonly countText = computed(() => {
    const total = Math.max(this.totalTurnsValue(), this.loadedTurns());
    return `Showing ${formatCount(this.loadedTurns())} of ${formatCount(total)} turns`;
  });

  private lastScrolled: number | null = null;

  constructor() {
    // A turn the player opened by landing on a hidden step stays open, so stepping back or
    // playing on doesn't fold it again and make the layout jump.
    effect(() => {
      const index = this.currentIndexValue();
      const items = this.itemsValue();
      untracked(() => {
        const runId = items[index]?.runId;
        if (!runId || this.expandedRuns().has(runId)) return;
        const group = groupReplayItems(items, new Set(), -1).find((item) => item.runId === runId);
        if (group && group.hidden > 0 && !group.rows.some((row) => row.index === index) && group.turn.index !== index) this.expand(runId);
      });
    });
    effect(() => {
      const index = this.currentIndexValue();
      this.itemsValue();
      untracked(() => {
        if (index < 0) return;
        // The first position needs no scroll unless the player starts further down (?run=).
        if (this.lastScrolled === null && index === 0) { this.lastScrolled = index; return; }
        if (index === this.lastScrolled) return;
        this.lastScrolled = index;
        afterNextRender(() => this.scrollToCurrent(index), { injector: this.injector });
      });
    });
  }

  protected title(item: ReplayItem): string {
    return item.run ? turnTitle(item.run) : 'Turn';
  }

  protected facts(item: ReplayItem): string[] {
    return item.run ? turnFacts(item.run, this.currencyValue()) : [];
  }

  protected statusWord(status: string): string { return replayStatusWord(status); }
  protected tone(status: string) { return replayStatusTone(status); }
  protected moreStepsLabel(hidden: number): string { return showMoreStepsLabel(hidden); }

  protected expand(runId: string): void {
    this.expandedRuns.update((runs) => new Set([...runs, runId]));
  }

  private scrollToCurrent(index: number): void {
    const element = this.host.nativeElement.querySelector<HTMLElement>(`[data-index="${index}"]`);
    if (!element || typeof element.scrollIntoView !== 'function') return;
    element.scrollIntoView({ block: 'nearest', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  }
}
