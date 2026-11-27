import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { IconComponent, PageComponent, PageHeaderComponent } from '@aura/shared/ui';
import { MORE_HUB_CARDS } from './more-hub-cards';

/** More hub (OBS-M-01): seven tools for digging deeper, each naming the old page it replaces. */
@Component({
  selector: 'obs-more-hub-page',
  standalone: true,
  imports: [RouterLink, IconComponent, PageComponent, PageHeaderComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-page>
      <aura-page-header title="More" description="Tools for digging deeper and setting things up. You rarely need these day to day." />
      <ul class="cards" aria-label="More tools">
        @for (card of cards; track card.id) {
          <li>
            <a class="card" [routerLink]="card.route" [attr.aria-labelledby]="'more-' + card.id + '-title'"
              [attr.aria-describedby]="'more-' + card.id + '-desc more-' + card.id + '-includes more-' + card.id + '-was'">
              <span class="icon"><aura-icon [icon]="card.icon" [size]="20" /></span>
              <span class="body">
                <span class="title" [id]="'more-' + card.id + '-title'">{{ card.title }}</span>
                <span class="description" [id]="'more-' + card.id + '-desc'">{{ card.description }}</span>
                <span class="includes" [id]="'more-' + card.id + '-includes'">{{ card.includes }}</span>
                <span class="was" [id]="'more-' + card.id + '-was'">Was: {{ card.was }}</span>
              </span>
              <aura-icon class="chevron" name="chevron-right" [size]="18" />
            </a>
          </li>
        }
      </ul>
      <p class="old-links">Old links still work: each old page opens its new home here, in Problems or in Quality.</p>
    </aura-page>
  `,
  styles: [`
    :host { display: block; }
    .cards { display: grid; gap: var(--space-4); grid-template-columns: repeat(auto-fill, minmax(min(100%, 20rem), 1fr)); list-style: none; margin: 0; padding: 0; }
    li { display: flex; min-width: 0; }
    .card { align-items: flex-start; background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-lg); box-sizing: border-box; color: var(--text); display: flex; gap: var(--space-4); padding: var(--space-6) var(--space-4) var(--space-6) var(--space-6); text-decoration: none; width: 100%; }
    .card:hover { border-color: var(--control-border); box-shadow: var(--shadow-sm); }
    .card:hover .title { color: var(--accent-text); }
    .icon { align-items: center; background: var(--accent-subtle); border-radius: var(--r-md); color: var(--accent-text); display: inline-flex; flex: none; height: 40px; justify-content: center; width: 40px; }
    .body { display: flex; flex: 1 1 auto; flex-direction: column; gap: var(--space-1); min-width: 0; }
    .title { font: var(--text-card-title); }
    .description { color: var(--text); }
    .includes { color: var(--text-muted); font: var(--text-meta); }
    .was { color: var(--text-muted); font: var(--text-meta); font-style: italic; margin-top: var(--space-2); }
    .chevron { align-self: center; color: var(--text-muted); flex: none; }
    .old-links { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    @media (prefers-reduced-motion: no-preference) { .card { transition: border-color .15s ease-out, box-shadow .15s ease-out; } }
    @media (max-width: 760px) { .card { padding: var(--space-4); } }
  `],
})
export class ObsMoreHubPageComponent {
  readonly cards = MORE_HUB_CARDS;
}
