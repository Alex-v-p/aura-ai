import { ChangeDetectionStrategy, Component, Input } from '@angular/core';

export type SkeletonVariant = 'line' | 'text' | 'row' | 'card' | 'circle' | 'block';

/**
 * Placeholder in the shape of the content that is loading. Always hidden from assistive tech;
 * pair it with a status message (aura-loading-state does this). Shimmer stops under reduced motion.
 */
@Component({
  selector: 'aura-skeleton',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { 'aria-hidden': 'true', '[class]': '"variant-" + variant' },
  template: `
    @for (item of items; track $index) {
      @switch (variant) {
        @case ('text') {
          <div class="sk-group">
            <div class="sk" style="width: 92%"></div>
            <div class="sk" style="width: 100%"></div>
            <div class="sk" style="width: 64%"></div>
          </div>
        }
        @case ('row') {
          <div class="sk-row">
            <div class="sk sk-tile"></div>
            <div class="sk-group grow">
              <div class="sk" [style.width]="rowWidths[$index % 3][0]"></div>
              <div class="sk sk-small" [style.width]="rowWidths[$index % 3][1]"></div>
            </div>
          </div>
        }
        @case ('card') {
          <div class="sk-card">
            <div class="sk sk-title"></div>
            <div class="sk-group">
              <div class="sk" style="width: 100%"></div>
              <div class="sk" style="width: 72%"></div>
            </div>
          </div>
        }
        @case ('circle') { <div class="sk sk-circle" [style.width]="width || '36px'" [style.height]="width || '36px'"></div> }
        @case ('block') { <div class="sk sk-block" [style.width]="width || '100%'" [style.height]="height || '120px'"></div> }
        @default { <div class="sk" [style.width]="width || '100%'" [style.height]="height || null"></div> }
      }
    }
  `,
  styles: [`
    :host { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
    :host(.variant-line) { gap: 8px; }
    :host(.variant-row) { gap: 0; }
    :host(.variant-circle) { flex-direction: row; flex-wrap: wrap; }
    .sk { animation: sk-shimmer 1.4s ease-in-out infinite; background: var(--surface-sunken); border-radius: 6px; flex: 0 0 auto; height: 12px; max-width: 100%; }
    .sk-small { height: 10px; }
    .sk-title { height: 16px; width: 45%; }
    .sk-tile { border-radius: 10px; height: 36px; width: 36px; }
    .sk-circle { border-radius: 999px; }
    .sk-block { border-radius: var(--r-md); }
    .sk-group { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
    .grow { flex: 1 1 auto; }
    .sk-row { align-items: center; border-top: 1px solid var(--border); display: flex; gap: 12px; padding: 12px 16px; }
    .sk-row:first-child { border-top: 0; }
    .sk-card { background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-md); display: flex; flex-direction: column; gap: 14px; padding: 20px; }
    @keyframes sk-shimmer { 0%, 100% { opacity: 1; } 50% { opacity: .55; } }
    @media (prefers-reduced-motion: reduce) { .sk { animation: none; } }
    @media (forced-colors: active) { .sk { border: 1px solid GrayText; } }
  `],
})
export class SkeletonComponent {
  @Input() variant: SkeletonVariant = 'line';
  @Input() count = 1;
  /** CSS width for line, block and circle. */
  @Input() width = '';
  /** CSS height for line and block. */
  @Input() height = '';

  protected readonly rowWidths = [['55%', '35%'], ['70%', '30%'], ['45%', '40%']] as const;

  get items(): number[] {
    const n = Math.max(1, Math.min(50, Math.floor(Number(this.count) || 1)));
    return Array.from({ length: n }, (_, i) => i);
  }
}
