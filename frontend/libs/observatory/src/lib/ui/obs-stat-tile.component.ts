import { ChangeDetectionStrategy, Component, Input, signal } from '@angular/core';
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
      <span class="label">{{ labelText() }}</span>
      <span class="value num" [class]="'tone-' + toneName()">{{ valueText() }}</span>
      @if (noteText()) { <span class="note">{{ noteText() }}</span> }
      <ng-content />
    </ng-template>
    @if (target(); as href) {
      <a class="tile interactive" [routerLink]="href" [queryParams]="query()">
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
  // Decorator inputs backed by signals: the vitest JIT setup cannot bind signal input().
  @Input({ required: true }) set label(value: string) { this.labelState.set(value); }
  @Input({ required: true }) set value(value: string) { this.valueState.set(value); }
  @Input() set note(value: string | null | undefined) { this.noteState.set(value ?? null); }
  @Input() set tone(value: ObsStatTone | null | undefined) { this.toneState.set(value ?? 'neutral'); }
  @Input() set link(value: string | readonly unknown[] | null | undefined) { this.linkState.set(value ?? null); }
  @Input() set queryParams(value: Record<string, string> | null | undefined) { this.queryState.set(value ?? null); }

  private readonly labelState = signal('');
  private readonly valueState = signal('');
  private readonly noteState = signal<string | null>(null);
  private readonly toneState = signal<ObsStatTone>('neutral');
  private readonly linkState = signal<string | readonly unknown[] | null>(null);
  private readonly queryState = signal<Record<string, string> | null>(null);

  readonly labelText = this.labelState.asReadonly();
  readonly valueText = this.valueState.asReadonly();
  readonly noteText = this.noteState.asReadonly();
  readonly toneName = this.toneState.asReadonly();
  readonly target = this.linkState.asReadonly();
  readonly query = this.queryState.asReadonly();
}
