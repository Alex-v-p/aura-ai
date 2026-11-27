import { ChangeDetectionStrategy, Component, ElementRef, EventEmitter, Input, Output, ViewChild } from '@angular/core';
import { ButtonComponent, StatusMessageComponent } from '@aura/shared/ui';
import { savedNeedsAttention, savedOutcomeBody, savedOutcomeTitle, savedProgressText, type SavedBulkOutcome, type SavedBulkProgress } from './memory-saved-bulk';

/** Sticky selection bar on Saved: "3 selected", Pin or Unpin, Turn off, Forget…, Clear, and progress with Stop while looping. */
@Component({
  selector: 'aura-memory-saved-bulk-bar',
  standalone: true,
  imports: [ButtonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <p class="sr-only" aria-live="polite" aria-atomic="true">{{ liveText }}</p>
    @if (count > 0 || progress) {
      <div class="bar" role="group" aria-label="Selected memories">
        @if (progress; as p) {
          <span class="label">{{ runningText }}</span>
          <span class="grow"></span>
          <button auraButton type="button" size="sm" icon="stop" #stopButton [class.stopping]="stopping" [attr.aria-disabled]="stopping ? 'true' : null" (click)="stopping || stop.emit()">{{ stopping ? 'Stopping…' : 'Stop' }}</button>
          <div class="track" role="progressbar" [attr.aria-valuenow]="p.done" aria-valuemin="0" [attr.aria-valuemax]="p.total" [attr.aria-label]="runningText">
            <span class="fill" [style.width.%]="p.total ? (p.done / p.total) * 100 : 0"></span>
          </div>
        } @else {
          <span class="label">{{ count }} selected</span>
          <span class="grow"></span>
          <div class="actions">
            @if (allPinned) {
              <button auraButton type="button" size="sm" icon="pin" [disabled]="disabled" (click)="unpin.emit()">Unpin</button>
            } @else {
              <button auraButton type="button" size="sm" icon="pin" [disabled]="disabled" (click)="pin.emit()">Pin</button>
            }
            <button auraButton type="button" size="sm" icon="pause" [disabled]="disabled" (click)="turnOff.emit()">Turn off</button>
            <button auraButton type="button" variant="danger" size="sm" icon="trash" [disabled]="disabled" (click)="forget.emit()">Forget…</button>
            <button auraButton type="button" variant="ghost" size="sm" [disabled]="disabled" (click)="clear.emit()">Clear</button>
          </div>
        }
      </div>
    }
  `,
  styles: [`
    :host { display: block; min-width: 0; position: sticky; top: var(--space-2); z-index: 3; }
    .bar { align-items: center; background: var(--surface-raised); border: 1px solid var(--border); border-radius: var(--r-md); box-shadow: var(--shadow-md); box-sizing: border-box; color: var(--text); display: flex; flex-wrap: wrap; font: var(--text-label); gap: var(--space-2); padding: var(--space-2) var(--space-2) var(--space-2) var(--space-4); }
    .label { font-variant-numeric: tabular-nums; }
    .grow { flex: 1 1 auto; }
    /* aria-disabled rather than disabled, so focus stays on the button while the current memory finishes. */
    .bar .stopping { cursor: default; opacity: .6; }
    .actions { display: flex; flex-wrap: wrap; gap: var(--space-2); }
    .track { background: var(--surface-subtle); border-radius: 999px; flex: 1 0 100%; height: 4px; overflow: hidden; }
    .fill { background: var(--accent); display: block; height: 100%; transition: width .2s ease-out; }
    .sr-only { border: 0; clip: rect(0 0 0 0); height: 1px; margin: -1px; overflow: hidden; padding: 0; position: absolute; white-space: nowrap; width: 1px; }
    @media (max-width: 760px) {
      .bar { padding: var(--space-2) var(--space-3); width: 100%; }
      .grow { display: none; }
      .label { flex: 1 0 100%; }
      .actions { width: 100%; }
      .actions button { flex: 1 1 auto; }
    }
    @media (prefers-reduced-motion: reduce) { .fill { transition: none; } }
    @media (forced-colors: active) { .bar { border-color: CanvasText; } .fill { background: Highlight; } }
  `],
})
export class MemorySavedBulkBarComponent {
  @Input() count = 0;
  /** Every selected memory is pinned, so the bar offers Unpin instead of Pin. */
  @Input() allPinned = false;
  @Input() progress: SavedBulkProgress | null = null;
  /** Stop was pressed: the button says "Stopping…" until the memory in progress finishes. */
  @Input() stopping = false;
  @Input() disabled = false;
  @Output() readonly pin = new EventEmitter<void>();
  @Output() readonly unpin = new EventEmitter<void>();
  @Output() readonly turnOff = new EventEmitter<void>();
  @Output() readonly forget = new EventEmitter<void>();
  @Output() readonly clear = new EventEmitter<void>();
  @Output() readonly stop = new EventEmitter<void>();
  @ViewChild('stopButton', { read: ElementRef }) private stopButton?: ElementRef<HTMLButtonElement>;

  get runningText(): string { return this.progress ? savedProgressText(this.progress) : ''; }
  get liveText(): string {
    if (this.progress) return this.stopping ? 'Stopping…' : this.runningText;
    return this.count > 0 ? `${this.count} selected` : '';
  }

  /** The page moves focus here when a run starts, since the buttons the user pressed disappear. */
  focusStop(): boolean { const button = this.stopButton?.nativeElement; button?.focus(); return !!button; }
}

/** Result of a run: "Pinned 4 memories.", or what failed and why with Try again for the failed ones. */
@Component({
  selector: 'aura-memory-saved-bulk-outcome',
  standalone: true,
  imports: [ButtonComponent, StatusMessageComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (outcome; as o) {
      <div class="wrap" tabindex="-1" #wrap>
        <aura-status-message [tone]="tone" [title]="title" dismissible (dismissed)="dismiss.emit()">
          @if (body) { <p class="text">{{ body }}</p> }
          @if (o.failed.length) {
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
export class MemorySavedBulkOutcomeComponent {
  @Input() outcome: SavedBulkOutcome | null = null;
  @Input() disabled = false;
  @Output() readonly retry = new EventEmitter<void>();
  @Output() readonly dismiss = new EventEmitter<void>();
  @ViewChild('wrap') private wrap?: ElementRef<HTMLElement>;

  get title(): string { return this.outcome ? savedOutcomeTitle(this.outcome) : ''; }
  get body(): string | null { return this.outcome ? savedOutcomeBody(this.outcome) : null; }
  get tone(): 'success' | 'warning' | 'info' {
    const o = this.outcome;
    if (!o) return 'info';
    if (o.failed.length || o.authStatus) return 'warning';
    return savedNeedsAttention(o) ? 'info' : 'success';
  }

  focus(): boolean { const wrap = this.wrap?.nativeElement; wrap?.focus(); return !!wrap; }
}
