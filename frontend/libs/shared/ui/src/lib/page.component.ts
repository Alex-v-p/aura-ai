import { ChangeDetectionStrategy, Component, Input } from '@angular/core';

export type AuraPageWidth = 'default' | 'wide' | 'narrow' | 'full';

/**
 * Page content frame inside the shell: centered column (1120px, 1280 wide for tables, 880 narrow
 * for settings-like pages), 32/40/48 padding on desktop, 20/16/32 on phones, 24px between blocks.
 * Usage: `<aura-page><aura-page-header title="Library" [tabs]="tabs" /> ...content... </aura-page>`.
 */
@Component({
  selector: 'aura-page',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class]': '"width-" + width' },
  template: '<ng-content />',
  styles: [`
    :host { box-sizing: border-box; display: flex; flex-direction: column; gap: 24px; margin: 0 auto; max-width: var(--content-max); min-width: 0; padding: 32px var(--gutter) 48px; width: 100%; }
    :host(.width-wide) { max-width: var(--content-max-wide); }
    :host(.width-narrow) { max-width: 880px; }
    :host(.width-full) { max-width: none; }
    @media (max-width: 760px) { :host { gap: 20px; padding: 20px var(--gutter) 32px; } }
  `],
})
export class PageComponent {
  @Input() width: AuraPageWidth = 'default';
}
