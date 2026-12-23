import { ChangeDetectionStrategy, Component, Input, computed, inject, signal } from '@angular/core';
import { ButtonComponent, IconComponent } from '@aura/shared/ui';
import { SkipBack, SkipForward } from 'lucide';
import { REPLAY_SPEEDS, speedLabel, type ReplaySpeed } from './replay.models';
import { ObsReplayStore } from './replay.store';

let nextId = 0;

/** Keys the player handles, as listed in aria-keyshortcuts. */
export const REPLAY_KEY_SHORTCUTS = 'ArrowLeft ArrowRight Space K Home End E';

/**
 * Player bar for the conversation replay: First, Back, Play/Pause, Next, Last, speed, position and
 * "Jump to first error". Reads and drives the page's ObsReplayStore. Keyboard shortcuts work while
 * focus is anywhere in the bar except the speed select; `announcement` is read out politely
 * (the page passes a short description of the current step). So screen readers are not flooded
 * during play, autoplay moves are not announced: the live region changes on the owner's own
 * moves, when play stops (paused or at the end) and when autoplay reaches an error.
 */
@Component({
  selector: 'obs-replay-player-controls',
  standalone: true,
  imports: [ButtonComponent, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div
      class="player"
      role="group"
      aria-label="Replay player"
      tabindex="0"
      [attr.aria-keyshortcuts]="shortcuts"
      [attr.aria-describedby]="hintId"
      (keydown)="onKeydown($event)"
    >
      <div class="transport">
        <button type="button" class="ctrl" aria-label="First step" title="First step (Home)"
          [attr.aria-disabled]="startDisabled() ? 'true' : null" (click)="startDisabled() || store.first()">
          <aura-icon [icon]="skipBack" [size]="18" />
        </button>
        <button type="button" class="ctrl" aria-label="Previous step" title="Previous step (Left arrow)"
          [attr.aria-disabled]="startDisabled() ? 'true' : null" (click)="startDisabled() || store.previous()">
          <aura-icon name="chevron-left" [size]="18" />
        </button>
        <button auraButton type="button" variant="primary" class="play" data-testid="replay-play"
          [icon]="store.playing() ? 'pause' : 'play'"
          [attr.aria-disabled]="empty() ? 'true' : null"
          [attr.title]="store.playing() ? 'Pause (Space or K)' : 'Play (Space or K)'"
          (click)="empty() || store.toggle()">{{ store.playing() ? 'Pause' : 'Play' }}</button>
        <button type="button" class="ctrl" aria-label="Next step" title="Next step (Right arrow)"
          [attr.aria-disabled]="nextDisabled() ? 'true' : null" (click)="nextDisabled() || store.next()">
          <aura-icon name="chevron-right" [size]="18" />
        </button>
        <button type="button" class="ctrl" aria-label="Last loaded step" title="Last loaded step (End)"
          [attr.aria-disabled]="lastDisabled() ? 'true' : null" (click)="lastDisabled() || store.last()">
          <aura-icon [icon]="skipForward" [size]="18" />
        </button>
      </div>

      <p class="position" data-testid="replay-position">
        {{ store.positionLabel() }}@if (store.loadingMore()) {<span class="loading"> · loading…</span>}
      </p>

      <div class="speed">
        <label [attr.for]="speedId">Speed</label>
        <select [id]="speedId" data-testid="replay-speed" (change)="onSpeed($event)">
          @for (speed of speeds; track speed) {
            <option [value]="speed" [selected]="speed === store.speed()">{{ label(speed) }}</option>
          }
        </select>
      </div>

      <div class="error-jump">
        <button auraButton type="button" size="sm" variant="secondary" icon="circle-alert" data-testid="replay-first-error"
          [busy]="store.seeking()"
          [attr.aria-disabled]="!store.hasErrors() ? 'true' : null"
          [attr.aria-describedby]="!store.hasErrors() ? reasonId : null"
          title="Jump to first error (E)"
          (click)="jumpToError()">Jump to first error</button>
        @if (!store.hasErrors()) {
          <span class="reason" [id]="reasonId">No errors in this chat</span>
        }
      </div>

      <p class="sr-only" [id]="hintId">Keys: left and right arrows step, Space or K plays and pauses, Home and End go to the first and last step, E jumps to the first error.</p>
      <p class="sr-only" role="status" aria-live="polite" aria-atomic="true" data-testid="replay-announcement">{{ spoken() }}</p>
    </div>
  `,
  styles: [`
    :host { display: block; }
    .player {
      align-items: center; background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-md);
      box-sizing: border-box; color: var(--text); column-gap: var(--space-4); display: flex; flex-wrap: wrap;
      padding: var(--space-2) var(--space-3); row-gap: var(--space-2);
    }
    .player:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
    .transport { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-1); }
    .ctrl {
      align-items: center; background: transparent; border: 1px solid var(--control-border); border-radius: var(--r-sm);
      color: var(--text); cursor: pointer; display: inline-flex; height: 36px; justify-content: center; padding: 0; width: 36px;
      -webkit-tap-highlight-color: transparent;
    }
    .ctrl:hover { background: var(--surface-subtle); }
    .ctrl:focus-visible, select:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
    .ctrl[aria-disabled='true'] { color: var(--disabled); cursor: not-allowed; }
    .ctrl[aria-disabled='true']:hover { background: transparent; }
    .play { min-width: 96px; }
    .position { color: var(--text-muted); font: var(--text-meta); font-variant-numeric: tabular-nums; margin: 0; }
    .speed { align-items: center; display: flex; gap: var(--space-2); }
    .speed label { color: var(--text-muted); font: var(--text-label); }
    select {
      background: var(--surface); border: 1px solid var(--control-border); border-radius: var(--r-sm); color: var(--text);
      font: var(--text-body); min-height: var(--control-height-sm); padding: 0 var(--space-2);
    }
    .error-jump { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-2); margin-left: auto; }
    .reason { color: var(--text-muted); font: var(--text-meta); }
    .sr-only { border: 0; clip: rect(0 0 0 0); height: 1px; margin: -1px; overflow: hidden; padding: 0; position: absolute; white-space: nowrap; width: 1px; }
    @media (pointer: coarse) {
      .ctrl { height: 44px; width: 44px; }
      select, .play, .error-jump button { min-height: 44px; }
    }
    @media (max-width: 480px) {
      .player { column-gap: var(--space-3); }
      .error-jump { margin-left: 0; }
    }
    @media (forced-colors: active) { .ctrl { border-color: ButtonText; } .ctrl[aria-disabled='true'] { color: GrayText; } }
  `],
})
export class ObsReplayPlayerControlsComponent {
  readonly store = inject(ObsReplayStore);
  /** Short description of the current step, announced politely (e.g. "Turn 2, step 3 of 6: tool use, failed"). */
  @Input() set announcement(value: string | null | undefined) {
    this.announcementSignal.set(value ?? '');
  }
  get announcement(): string {
    return this.announcementSignal();
  }

  private readonly announcementSignal = signal('');
  private lastSpoken = '';
  /**
   * What the live region says: the latest `announcement`, except while autoplay is moving through
   * steps that are not errors, when it keeps the last thing said.
   */
  readonly spoken = computed(() => {
    const text = this.announcementSignal();
    const quiet = this.store.playing() && this.store.lastMove() === 'auto' && !this.store.current()?.isError;
    if (!quiet) this.lastSpoken = text;
    return this.lastSpoken;
  });

  readonly speeds = REPLAY_SPEEDS;
  readonly skipBack = SkipBack;
  readonly skipForward = SkipForward;
  readonly shortcuts = REPLAY_KEY_SHORTCUTS;
  private readonly uid = ++nextId;
  readonly speedId = `obs-replay-speed-${this.uid}`;
  readonly reasonId = `obs-replay-error-reason-${this.uid}`;
  readonly hintId = `obs-replay-keys-${this.uid}`;

  label(speed: ReplaySpeed): string {
    return speedLabel(speed);
  }

  empty(): boolean {
    return this.store.items().length === 0;
  }

  startDisabled(): boolean {
    return this.empty() || this.store.atStart();
  }

  nextDisabled(): boolean {
    return this.empty() || this.store.atEnd() || this.store.loadingMore();
  }

  lastDisabled(): boolean {
    return this.empty() || this.store.currentIndex() >= this.store.items().length - 1;
  }

  onSpeed(event: Event): void {
    const value = Number((event.target as HTMLSelectElement).value);
    const speed = REPLAY_SPEEDS.find((item) => item === value);
    if (speed !== undefined) this.store.setSpeed(speed);
  }

  jumpToError(): void {
    if (!this.store.hasErrors() || this.store.seeking()) return;
    void this.store.jumpToFirstError();
  }

  onKeydown(event: KeyboardEvent): void {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
    const target = event.target as HTMLElement | null;
    const tag = target?.tagName;
    if (tag === 'SELECT' || tag === 'INPUT' || tag === 'TEXTAREA' || target?.isContentEditable) return;
    const onButton = tag === 'BUTTON' || tag === 'A';
    const key = event.key;
    switch (key) {
      case 'ArrowLeft':
        if (!this.startDisabled()) this.store.previous();
        break;
      case 'ArrowRight':
        if (!this.nextDisabled()) this.store.next();
        break;
      case ' ':
      case 'Spacebar':
        // Space on a button activates that button; only the bar itself treats it as play/pause.
        if (onButton) return;
        if (!this.empty()) this.store.toggle();
        break;
      case 'k':
      case 'K':
        if (!this.empty()) this.store.toggle();
        break;
      case 'Home':
        if (!this.empty()) this.store.first();
        break;
      case 'End':
        if (!this.empty()) this.store.last();
        break;
      case 'e':
      case 'E':
        this.jumpToError();
        break;
      default:
        return;
    }
    event.preventDefault();
  }
}
