import { ChangeDetectionStrategy, Component, Input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { IconComponent } from '@aura/shared/ui';
import type { NeedsLookView } from './health-view-model';

/** "Needs a look" (OBS-H-16): at most 3 items, each linking to where it is fixed. */
@Component({
  selector: 'obs-health-needs-look',
  standalone: true,
  imports: [RouterLink, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="look" aria-labelledby="health-needs-look">
      <div class="head">
        <h2 id="health-needs-look">Needs a look</h2>
        @if (asOf) {
          <span class="meta">{{ asOf }}</span>
        } @else if (view.shown) {
          <span class="meta">{{ view.shown }} of {{ view.total }}</span>
        }
        @if (view.total > view.shown) {
          <a class="see-all" routerLink="/problems">See all {{ view.total }}</a>
        }
      </div>

      @if (view.items.length) {
        <ul class="list">
          @for (item of view.items; track item.key) {
            <li>
              <a class="item" [routerLink]="item.link" [queryParams]="item.queryParams">
                <span [class]="'ico tone-' + item.tone" aria-hidden="true"><aura-icon [name]="item.icon" [size]="18" /></span>
                <span class="text">
                  <span class="title">{{ item.title }}</span>
                  <span class="detail">
                    {{ item.detail }}
                    @if (item.partId) { <span class="mono">{{ item.partId }}</span> }
                  </span>
                </span>
                <span class="source">{{ item.source }}</span>
                <aura-icon class="chevron" name="chevron-right" [size]="18" />
              </a>
            </li>
          }
        </ul>
      } @else {
        <p class="calm">
          <aura-icon name="circle-check" [size]="18" />
          <span><b>Nothing needs a look.</b> No failed answers, failing parts or stuck work today.</span>
        </p>
      }
    </section>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .look { display: flex; flex-direction: column; gap: var(--space-3); }
    .head { align-items: baseline; display: flex; flex-wrap: wrap; gap: var(--space-3); }
    h2 { color: var(--text); font: var(--text-section); margin: 0; }
    .meta { color: var(--text-muted); font: var(--text-meta); }
    .see-all { color: var(--accent-text); font: var(--text-label); margin-left: auto; }
    .list { background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-lg); list-style: none; margin: 0; overflow: hidden; padding: 0; }
    .list li + li { border-top: 1px solid var(--border); }
    .item { align-items: center; color: var(--text); display: flex; gap: var(--space-3); min-height: 44px; padding: 14px 16px; text-decoration: none; }
    .item:hover { background: var(--surface-subtle); }
    .item:focus-visible { outline: 2px solid var(--focus); outline-offset: -2px; }
    .ico { align-items: center; border-radius: var(--r-sm); display: flex; flex: 0 0 36px; height: 36px; justify-content: center; width: 36px; }
    .tone-warning { background: var(--warning-surface); color: var(--warning-text); }
    .tone-danger { background: var(--danger-surface); color: var(--danger-text); }
    .text { display: flex; flex: 1 1 auto; flex-direction: column; gap: 2px; min-width: 0; }
    .title { font-weight: 600; overflow-wrap: anywhere; }
    .detail { color: var(--text-muted); font: var(--text-meta); overflow-wrap: anywhere; }
    .mono { font-family: var(--font-mono); }
    .source { color: var(--text-muted); flex: 0 0 auto; font: var(--text-meta); }
    .chevron { color: var(--text-muted); flex: 0 0 auto; }
    .calm { align-items: flex-start; background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-lg); color: var(--text-muted); display: flex; gap: var(--space-2); margin: 0; padding: 14px 16px; }
    .calm aura-icon { color: var(--success-text); flex: 0 0 auto; margin-top: 2px; }
    .calm b { color: var(--text); }
    @media (max-width: 760px) { .source { display: none; } }
  `],
})
export class ObsHealthNeedsLookComponent {
  @Input({ required: true }) view!: NeedsLookView;
  @Input() asOf: string | null = null;
}
