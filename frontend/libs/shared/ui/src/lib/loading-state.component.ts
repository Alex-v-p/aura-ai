import { ChangeDetectionStrategy, Component, EventEmitter, Input, OnDestroy, OnInit, Output, booleanAttribute, signal } from '@angular/core';
import { ButtonComponent } from './button.component';
import { SkeletonComponent } from './skeleton.component';

export type LoadingSkeleton = 'none' | 'line' | 'text' | 'row' | 'card';
export interface LoadingProgress { done: number; total: number; label?: string }

export const STILL_LOADING_TEXT = 'Still loading…';

/**
 * Loading: a dot and label by default, or a skeleton in the content's shape with the label
 * read once by screen readers. After `slowAfterMs` it adds "Still loading…". Long jobs pass
 * `progress` (step text + progress bar) and `stoppable` (Stop button).
 */
@Component({
  selector: 'aura-loading-state',
  standalone: true,
  imports: [ButtonComponent, SkeletonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <!-- No aria-busy here: screen readers (JAWS) hold back live-region updates inside a busy
         element, so "Loading" / "Still loading…" would never be read. Consumers mark the region
         being replaced as busy, not this indicator. -->
    <div class="loading">
      @if (skeleton === 'none') {
        <div class="loading-state" role="status" aria-live="polite">
          <span class="loading-mark" aria-hidden="true"></span>
          <span>{{ label }}</span>
          @if (slow()) { <span class="slow">{{ stillLoading }}</span> }
        </div>
      } @else {
        <div class="sr-only" role="status" aria-live="polite">{{ label }}@if (slow()) { <span>. {{ stillLoading }}</span> }</div>
        <aura-skeleton [variant]="skeleton" [count]="count" />
        @if (slow()) { <p class="slow slow-visible" aria-hidden="true">{{ stillLoading }}</p> }
      }
      @if (progress || stoppable) {
        <div class="progress-row">
          @if (progress) {
            <div class="progress">
              <span class="progress-text">{{ progressText }}</span>
              <div class="bar" role="progressbar" [attr.aria-label]="progressText" aria-valuemin="0"
                [attr.aria-valuemax]="progressTotal" [attr.aria-valuenow]="progressDone">
                <span class="bar-fill" [style.width.%]="progressPercent"></span>
              </div>
            </div>
          }
          @if (stoppable) {
            <button auraButton type="button" variant="secondary" size="sm" icon="stop" (click)="stop.emit()">Stop</button>
          }
        </div>
      }
    </div>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .loading { display: flex; flex-direction: column; gap: 12px; }
    .loading-state { align-items: center; color: var(--text-muted); display: flex; flex-wrap: wrap; gap: 10px; justify-content: center; padding: 32px 16px; }
    .loading-mark { animation: loading-pulse 1.2s ease-in-out infinite; background: var(--accent); border-radius: 999px; height: 10px; width: 10px; }
    .slow { color: var(--text-muted); font: var(--text-meta); }
    .slow-visible { margin: 0; text-align: center; }
    .progress-row { align-items: center; display: flex; flex-wrap: wrap; gap: 12px; }
    .progress { display: flex; flex: 1 1 200px; flex-direction: column; gap: 6px; min-width: 0; }
    .progress-text { color: var(--text); font: var(--text-label); overflow-wrap: anywhere; }
    .bar { background: var(--surface-sunken); border-radius: 999px; height: 6px; overflow: hidden; }
    .bar-fill { background: var(--accent); border-radius: inherit; display: block; height: 100%; transition: width .25s ease-out; }
    .sr-only { border: 0; clip: rect(0 0 0 0); height: 1px; margin: -1px; overflow: hidden; padding: 0; position: absolute; white-space: nowrap; width: 1px; }
    @keyframes loading-pulse { 0%, 100% { opacity: .35; transform: scale(.8); } 50% { opacity: 1; transform: scale(1); } }
    @media (prefers-reduced-motion: reduce) { .loading-mark { animation: none; opacity: .75; } .bar-fill { transition: none; } }
    @media (forced-colors: active) { .bar { border: 1px solid CanvasText; } .bar-fill { background: Highlight; } }
  `],
})
export class LoadingStateComponent implements OnInit, OnDestroy {
  @Input() label = 'Loading';
  @Input() skeleton: LoadingSkeleton = 'none';
  @Input() count = 3;
  /** After this long, "Still loading…" appears. 0 or less turns it off. */
  @Input() slowAfterMs = 8000;
  @Input() progress: LoadingProgress | null = null;
  @Input({ transform: booleanAttribute }) stoppable = false;
  @Output() readonly stop = new EventEmitter<void>();

  readonly slow = signal(false);
  protected readonly stillLoading = STILL_LOADING_TEXT;
  private slowTimer: ReturnType<typeof setTimeout> | null = null;

  ngOnInit(): void {
    if (this.slowAfterMs > 0 && Number.isFinite(this.slowAfterMs)) {
      this.slowTimer = setTimeout(() => { this.slowTimer = null; this.slow.set(true); }, this.slowAfterMs);
    }
  }

  ngOnDestroy(): void {
    if (this.slowTimer !== null) clearTimeout(this.slowTimer);
    this.slowTimer = null;
  }

  get progressTotal(): number { return Math.max(0, Math.floor(this.progress?.total ?? 0)); }
  get progressDone(): number { return Math.min(this.progressTotal, Math.max(0, Math.floor(this.progress?.done ?? 0))); }
  get progressText(): string {
    if (!this.progress) return '';
    return this.progress.label ?? `Step ${this.progressDone} of ${this.progressTotal}`;
  }
  get progressPercent(): number { return this.progressTotal ? (this.progressDone / this.progressTotal) * 100 : 0; }
}
