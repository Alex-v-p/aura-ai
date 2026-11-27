import { ChangeDetectionStrategy, Component, Input } from '@angular/core';
import { RouterLink } from '@angular/router';

export type MemorySection = 'saved' | 'review' | 'options';

/**
 * Memory sub-pages as a chip-link row (Saved · To review (count) · Options) with a one-line
 * description, as drawn on W2MemSaved. `reviewCount` null hides the count.
 */
@Component({
  selector: 'aura-memory-saved-subnav',
  standalone: true,
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="sub">
      <nav class="links" aria-label="Memory">
        <a class="link" routerLink="/memory" [class.on]="active === 'saved'" [attr.aria-current]="active === 'saved' ? 'page' : null">Saved</a>
        <a class="link" routerLink="/memory/candidates" [class.on]="active === 'review'" [attr.aria-current]="active === 'review' ? 'page' : null">
          To review
          @if (reviewCountUnavailable) {
            <span class="count" aria-hidden="true">–</span><span class="sr-only">, count unavailable</span>
          } @else if (reviewCount !== null && reviewCount > 0) {
            <span class="count" aria-hidden="true">{{ reviewCountText }}</span>
            <span class="sr-only">, {{ reviewCountText }} waiting</span>
          }
        </a>
        <a class="link" routerLink="/memory/settings" [class.on]="active === 'options'" [attr.aria-current]="active === 'options' ? 'page' : null">Options</a>
      </nav>
      @if (description) { <p class="description">{{ description }}</p> }
    </div>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .sub { align-items: center; display: flex; flex-wrap: wrap; gap: 12px; justify-content: space-between; }
    .links { display: flex; flex-wrap: wrap; gap: 8px; }
    .link { align-items: center; background: var(--surface); border: 1px solid var(--control-border); border-radius: 999px; box-sizing: border-box; color: var(--text); display: inline-flex; font: var(--text-label); font-size: .8125rem; font-weight: 500; gap: 6px; height: 32px; padding: 0 12px; text-decoration: none; white-space: nowrap; }
    .link:hover { background: var(--surface-subtle); }
    .link.on { background: var(--text); border-color: var(--text); color: var(--canvas); }
    .link:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
    .count { align-items: center; background: var(--accent-subtle); border-radius: 999px; color: var(--accent-text); display: inline-flex; font-size: .75rem; font-variant-numeric: tabular-nums; font-weight: 700; height: 20px; justify-content: center; min-width: 20px; padding: 0 6px; box-sizing: border-box; }
    .link.on .count { background: var(--canvas); color: var(--text); }
    .description { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    .sr-only { border: 0; clip: rect(0 0 0 0); height: 1px; margin: -1px; overflow: hidden; padding: 0; position: absolute; white-space: nowrap; width: 1px; }
    @media (pointer: coarse) { .link { height: 44px; } }
    @media (forced-colors: active) { .link.on { outline: 2px solid Highlight; } }
  `],
})
export class MemorySavedSubnavComponent {
  @Input() active: MemorySection = 'saved';
  @Input() reviewCount: number | null = null;
  @Input() reviewCountMore = false;
  /** The count couldn't be loaded: show a dash instead of a number. */
  @Input() reviewCountUnavailable = false;
  @Input() description = 'What Aura remembers about you. Assistants use it to help.';

  get reviewCountText(): string { return `${this.reviewCount ?? 0}${this.reviewCountMore ? '+' : ''}`; }
}
