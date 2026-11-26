import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { RouterLink } from '@angular/router';

export type ObsStatTone = 'neutral' | 'success' | 'warning' | 'danger';

/**
 * One figure with a label and an optional plain note (Health "Today" tiles, Quality pass rate).
 * With `link` the whole tile is a router link. Content projected after the note (a sparkline,
 * a small breakdown) renders at the bottom.
 */
@Component({
  selector: 'obs-stat-tile',
  standalone: true,
  imports: [NgTemplateOutlet, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ng-template #body>
      <span class="label">{{ label() }}</span>
      <span class="value num" [class]="'tone-' + tone()">{{ value() }}</span>
      @if (note()) { <span class="note">{{ note() }}</span> }
      <ng-content />
    </ng-template>
    @if (link(); as target) {
      <a class="tile interactive" [routerLink]="target" [queryParams]="queryParams()">
        <ng-container [ngTemplateOutlet]="body" />
      </a>
    } @else {
      <div class="tile"><ng-container [ngTemplateOutlet]="body" /></div>
    }
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .tile { background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-lg); box-sizing: border-box; color: var(--text); display: flex; flex-direction: column; gap: 4px; height: 100%; min-width: 0; padding: 20px; text-decoration: none; }
    .tile.interactive:hover { border-color: var(--control-border); }
    .label { color: var(--text-muted); font: var(--text-label); }
    .value { font-size: 28px; font-weight: 700; letter-spacing: -0.01em; line-height: 1.2; overflow-wrap: anywhere; }
    .value.tone-success { color: var(--success-text); }
    .value.tone-warning { color: var(--warning-text); }
    .value.tone-danger { color: var(--danger-text); }
    .note { color: var(--text-muted); font: var(--text-meta); }
  `],
})
export class ObsStatTileComponent {
  readonly label = input.required<string>();
  readonly value = input.required<string>();
  readonly note = input<string | null>(null);
  readonly tone = input<ObsStatTone>('neutral');
  readonly link = input<string | readonly unknown[] | null>(null);
  readonly queryParams = input<Record<string, string> | null>(null);
}
