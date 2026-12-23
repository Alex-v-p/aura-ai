import { ChangeDetectionStrategy, Component, Input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { IconComponent, PillComponent, type AuraPillTone } from '@aura/shared/ui';
import { formatDurationMs } from '../../observatory-models';
import { SLOW_MARK_PERCENT, slowBarPercent } from './problems-view';

/**
 * One run row on Problems › Failed and Slow: title, "10:42 · Chat answers · model", the time it
 * took, a status pill and a chevron. The whole row links to the run page.
 */
@Component({
  selector: 'obs-problem-row',
  standalone: true,
  imports: [RouterLink, PillComponent, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <a class="row" [routerLink]="['/problems', runId]" [attr.title]="title">
      <span class="copy">
        <span class="title">{{ title }}</span>
        <span class="meta">{{ meta }}</span>
      </span>
      @if (showBar) {
        <span class="bar" aria-hidden="true">
          <span class="track"><span class="fill" [style.width.%]="barPercent"></span></span>
          <span class="mark" [style.left.%]="markPercent"></span>
        </span>
      }
      <span class="end">
        <span class="duration num" [class.hide-phone]="!showBar">{{ duration }}</span>
        <aura-pill [tone]="tone">{{ statusLabel }}</aura-pill>
      </span>
      <aura-icon class="chevron" name="chevron-right" [size]="18" />
    </a>
  `,
  styles: [`
    :host { display: block; }
    .row { align-items: center; border-top: 1px solid var(--border); color: var(--text); display: flex; gap: var(--space-3); min-height: 56px; padding: var(--space-3) var(--space-4); text-decoration: none; }
    .row:hover { background: var(--surface-subtle); }
    .row:focus-visible { outline: 2px solid var(--focus); outline-offset: -2px; }
    .copy { display: flex; flex: 1 1 auto; flex-direction: column; gap: 2px; min-width: 0; }
    .title { font: var(--text-label); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .meta { color: var(--text-muted); font: var(--text-meta); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .bar { flex: 0 0 220px; position: relative; }
    .track { background: var(--surface-sunken); border-radius: 999px; display: block; height: 8px; overflow: hidden; }
    .fill { background: var(--warning); border-radius: 999px; display: block; height: 100%; }
    .mark { background: var(--text-muted); height: 16px; position: absolute; top: -4px; width: 2px; }
    .end { align-items: center; display: flex; flex: 0 0 auto; gap: var(--space-3); }
    .duration { font: var(--text-label); font-variant-numeric: tabular-nums; }
    .chevron { color: var(--text-muted); flex: 0 0 auto; }
    @media (max-width: 760px) {
      .row { padding: var(--space-3); }
      .bar, .hide-phone { display: none; }
    }
  `],
})
export class ObsProblemRowComponent {
  @Input({ required: true }) runId = '';
  @Input({ required: true }) title = '';
  @Input() meta = '';
  @Input() durationMs: number | null = null;
  @Input() statusLabel = 'Failed';
  @Input() tone: AuraPillTone = 'danger';
  /** Slow tab: a bar on the 30 s scale with a mark at 20 s. */
  @Input() showBar = false;

  readonly markPercent = SLOW_MARK_PERCENT;
  get duration(): string { return formatDurationMs(this.durationMs); }
  get barPercent(): number { return slowBarPercent(this.durationMs); }
}
