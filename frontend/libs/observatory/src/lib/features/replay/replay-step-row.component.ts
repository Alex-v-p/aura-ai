import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { IconComponent } from '@aura/shared/ui';
import type { ReplayItem } from './replay.models';
import {
  REPLAY_GAP_ICON, REPLAY_GAP_TITLE, replayCategoryIcon, replayCategoryLabel, replayGapSentence, stepDetailLabel, stepErrorText, stepFacts,
} from './replay-wording';

/**
 * One step or gap on the replay timeline. Presentational: the timeline owns the list item,
 * the highlight (`aria-current="step"`) and scrolling. Clicking the step name moves the player
 * there; the links open the run page's Steps tab and, for a failed step, its logs.
 */
@Component({
  selector: 'obs-replay-step-row',
  standalone: true,
  imports: [RouterLink, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (item; as row) {
      @if (row.kind === 'gap') {
        <div class="row gap">
          <span class="dot dot-gap"><aura-icon [icon]="gapIcon" [size]="14" /></span>
          <div class="body">
            <span class="head">
              <button type="button" class="name" (click)="selectRow.emit(row.index)">{{ gapTitle }}</button>
              @if (current) {<span class="now">Now</span>}
            </span>
            <p class="facts">{{ gapSentence() }}</p>
          </div>
        </div>
      } @else if (row.step; as step) {
        <div class="row" [class.error]="row.isError">
          <span class="dot" [class.dot-error]="row.isError">
            <aura-icon [icon]="icon()" [size]="14" />
          </span>
          <div class="body">
            <span class="head">
              <button type="button" class="name" (click)="selectRow.emit(row.index)">
                {{ label() }}@if (row.isError) {<span class="state">, failed</span>}
              </button>
              @if (current) {<span class="now">Now</span>}
            </span>
            @if (detail(); as text) {
              <p class="detail">{{ text }}</p>
            }
            @if (facts().length) {
              <p class="facts">
                @for (fact of facts(); track $index) {
                  @if ($index > 0) {<span aria-hidden="true"> · </span>}<span [class.mono]="fact === step.model">{{ fact }}</span>
                }
              </p>
            }
            @if (row.isError) {
              <p class="error-text">
                <aura-icon name="circle-x" [size]="14" />
                <span>{{ errorText() }}</span>
              </p>
            }
            @if (row.runId) {
              <p class="links">
                <a [routerLink]="stepsLink()">Steps<span class="sr-only"> of this run</span></a>
                @if (row.isError) {
                  <a [routerLink]="logsLink()">Logs<span class="sr-only"> of this run</span></a>
                }
              </p>
            }
          </div>
        </div>
      }
    }
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .row { display: grid; gap: var(--space-3); grid-template-columns: 24px minmax(0, 1fr); min-width: 0; }
    .dot {
      align-items: center; background: var(--surface-sunken); border-radius: 999px; color: var(--text-muted);
      display: inline-flex; height: 24px; justify-content: center; position: relative; width: 24px; z-index: 1;
    }
    .dot-error { background: var(--danger-surface); color: var(--danger-text); }
    .dot-gap { background: var(--warning-surface); color: var(--warning-text); }
    .body { display: grid; gap: var(--space-1); min-width: 0; }
    .name {
      align-items: center; background: none; border: 0; border-radius: var(--r-sm); color: var(--text); cursor: pointer;
      display: inline-flex; font: var(--text-label); justify-self: start; margin: 0 calc(-1 * var(--space-1)); min-height: 24px;
      padding: 0 var(--space-1); text-align: left;
    }
    .name:hover { color: var(--accent-text); text-decoration: underline; }
    .error .name { color: var(--danger-text); }
    .state { font-weight: 600; }
    .head { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-2); min-width: 0; }
    .now {
      background: var(--accent); border-radius: 999px; color: var(--on-accent); font: var(--text-meta); font-weight: 700;
      line-height: 18px; padding: 0 var(--space-2);
    }
    p { margin: 0; }
    .detail { color: var(--text); font: var(--text-meta); }
    .facts { color: var(--text-muted); font: var(--text-meta); font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
    .mono { font-family: var(--font-mono); }
    .error-text { align-items: flex-start; color: var(--text); display: flex; font: var(--text-meta); gap: var(--space-2); }
    .error-text aura-icon { color: var(--danger-text); margin-top: 2px; }
    .links { display: flex; flex-wrap: wrap; font: var(--text-meta); gap: var(--space-1) var(--space-4); }
    .links a { align-items: center; color: var(--accent-text); display: inline-flex; min-height: 24px; }
    @media (max-width: 760px) {
      .name, .links a { min-height: 44px; }
    }
    @media (forced-colors: active) { .dot, .now { border: 1px solid CanvasText; } }
  `],
})
export class ObsReplayStepRowComponent {
  @Input() item: ReplayItem | null = null;
  /** The player is on this row: shows the "Now" marker (the timeline sets aria-current). */
  @Input() current = false;
  /** Emits the row's flat index when the step name is clicked. */
  @Output() readonly selectRow = new EventEmitter<number>();

  protected readonly gapIcon = REPLAY_GAP_ICON;
  protected readonly gapTitle = REPLAY_GAP_TITLE;

  protected icon() { return replayCategoryIcon(this.item?.step?.category ?? 'other'); }
  protected label(): string { return replayCategoryLabel(this.item?.step?.category ?? 'other'); }
  protected detail(): string | null { return this.item?.step ? stepDetailLabel(this.item.step) : null; }
  protected facts(): string[] { return this.item?.step ? stepFacts(this.item.step) : []; }
  protected errorText(): string { return this.item?.step ? stepErrorText(this.item.step) : ''; }
  protected gapSentence(): string { return replayGapSentence(this.item?.gap?.kind ?? ''); }
  protected stepsLink(): string[] { return ['/problems', this.item?.runId ?? '', 'steps']; }
  protected logsLink(): string[] { return ['/problems', this.item?.runId ?? '', 'details']; }
}
