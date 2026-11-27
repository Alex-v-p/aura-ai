import { ChangeDetectionStrategy, Component, ElementRef, EventEmitter, Input, Output, ViewChild } from '@angular/core';
import { ButtonComponent, StatusMessageComponent } from '@aura/shared/ui';
import { outcomeTitle, progressText, type BulkOutcome, type BulkProgress } from './memory-review-bulk';

/**
 * Sticky selection bar for MEM-22: count, Keep / Don't keep / Clear, and progress while looping.
 * The light-on-dark buttons are local overrides: the shared button has no inverted variant yet.
 */
@Component({
  selector: 'aura-memory-review-bulk-bar',
  standalone: true,
  imports: [ButtonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <p class="sr-only" aria-live="polite" aria-atomic="true">{{ liveText }}</p>
    @if (count > 0 || progress) {
      <div class="bar" role="group" aria-label="Selected suggestions">
        @if (progress; as p) {
          <span class="label">{{ runningText }}</span>
          <span class="grow"></span>
          <button auraButton type="button" variant="ghost" size="sm" class="ghost" #stopButton (click)="stop.emit()">Stop</button>
          <div class="track" role="progressbar" [attr.aria-valuenow]="p.done" aria-valuemin="0" [attr.aria-valuemax]="p.total" [attr.aria-label]="runningText">
            <span class="fill" [style.width.%]="p.total ? (p.done / p.total) * 100 : 0"></span>
          </div>
        } @else {
          <span class="label">{{ count }} selected</span>
          <span class="grow"></span>
          <button auraButton type="button" size="sm" class="inv" icon="check" [disabled]="disabled" (click)="keep.emit()">Keep selected</button>
          <button auraButton type="button" variant="ghost" size="sm" class="ghost" [disabled]="disabled" (click)="reject.emit()">Don't keep selected</button>
          <button auraButton type="button" variant="ghost" size="sm" class="ghost" [disabled]="disabled" (click)="clear.emit()">Clear selection</button>
        }
      </div>
    }
  `,
  styles: [`
    :host { display: block; min-width: 0; position: sticky; top: var(--space-2); z-index: 3; }
    .bar { align-items: center; background: var(--text); border-radius: var(--r-md); box-shadow: var(--shadow-md); color: var(--canvas); display: flex; flex-wrap: wrap; font: var(--text-label); gap: var(--space-2); padding: var(--space-2) var(--space-2) var(--space-2) var(--space-4); }
    .label { font-variant-numeric: tabular-nums; }
    .grow { flex: 1 1 auto; }
    .bar .inv { background: var(--canvas); border-color: var(--canvas); color: var(--text); }
    .bar .ghost { background: transparent; border-color: transparent; color: var(--canvas); }
    .bar .ghost:hover, .bar .inv:hover { opacity: .88; }
    .bar .ghost:focus-visible, .bar .inv:focus-visible { outline-color: var(--canvas); }
    .track { background: color-mix(in srgb, var(--canvas) 24%, transparent); border-radius: 999px; flex: 1 0 100%; height: 4px; overflow: hidden; }
    .fill { background: var(--canvas); display: block; height: 100%; transition: width .2s ease-out; }
    @media (max-width: 760px) { .bar { padding-left: var(--space-3); } }
    @media (prefers-reduced-motion: reduce) { .fill { transition: none; } }
    @media (forced-colors: active) { .bar { border: 1px solid CanvasText; } }
  `],
})
export class MemoryReviewBulkBarComponent {
  @Input() count = 0;
  @Input() progress: BulkProgress | null = null;
  @Input() disabled = false;
  @Output() readonly keep = new EventEmitter<void>();
  @Output() readonly reject = new EventEmitter<void>();
  @Output() readonly clear = new EventEmitter<void>();
  @Output() readonly stop = new EventEmitter<void>();
  @ViewChild('stopButton', { read: ElementRef }) private stopButton?: ElementRef<HTMLButtonElement>;

  get runningText(): string { return this.progress ? progressText(this.progress) : ''; }
  get liveText(): string { return this.progress ? this.runningText : this.count > 0 ? `${this.count} selected` : ''; }

  /** The page moves focus here when a run starts, since the buttons the user pressed disappear. */
  focusStop(): void { this.stopButton?.nativeElement.focus(); }
}

/** Result of a bulk run that needs attention: "4 of 6 kept", what failed and why, Try again for the failed ones. */
@Component({
  selector: 'aura-memory-review-bulk-outcome',
  standalone: true,
  imports: [ButtonComponent, StatusMessageComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (outcome; as o) {
      <div class="wrap" tabindex="-1" #wrap>
        <aura-status-message [tone]="o.failed.length || o.authStatus ? 'warning' : 'info'" [title]="title" dismissible (dismissed)="dismiss.emit()">
          @if (o.failed.length) {
            <p class="text">{{ o.failed.length }} couldn't be {{ o.decision === 'keep' ? 'saved' : 'removed' }} and {{ o.failed.length === 1 ? 'is' : 'are' }} still selected.</p>
            <ul class="items">
              @for (item of o.failed; track item.id) { <li><span class="item-text">{{ item.text }}</span> <span class="why">{{ item.message }}</span></li> }
            </ul>
          }
          @if (o.skipped.length) {
            <p class="text">{{ o.skipped.length }} {{ o.skipped.length === 1 ? 'was' : 'were' }} skipped:</p>
            <ul class="items">
              @for (item of o.skipped; track item.id) { <li><span class="item-text">{{ item.text }}</span> <span class="why">{{ item.why }}</span></li> }
            </ul>
          }
          @if (o.stopped && !o.authStatus) { <p class="text">You stopped it. The rest are still selected.</p> }
          @if (o.failed.length && !o.authStatus) {
            <button auraButton type="button" variant="secondary" size="sm" icon="refresh" [disabled]="disabled" (click)="retry.emit()">Try again</button>
          }
        </aura-status-message>
      </div>
    }
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .wrap { border-radius: var(--r-md); }
    .wrap:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
    .text { margin: 0 0 var(--space-2); }
    .items { display: flex; flex-direction: column; gap: var(--space-1); margin: 0 0 var(--space-3); padding-left: var(--space-4); }
    .item-text { font-weight: 600; overflow-wrap: anywhere; }
    .why { color: var(--text-muted); }
  `],
})
export class MemoryReviewBulkOutcomeComponent {
  @Input() outcome: BulkOutcome | null = null;
  @Input() disabled = false;
  @Output() readonly retry = new EventEmitter<void>();
  @Output() readonly dismiss = new EventEmitter<void>();
  @ViewChild('wrap') private wrap?: ElementRef<HTMLElement>;
  get title(): string { return this.outcome ? outcomeTitle(this.outcome) : ''; }

  focus(): void { this.wrap?.nativeElement.focus(); }
}
