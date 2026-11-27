import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink, type UrlSegment } from '@angular/router';
import { ButtonComponent, PageComponent, PageHeaderComponent, TableBoxComponent } from '@aura/shared/ui';
import { OBS_MOVED_PAGES } from './old-links';

const MAX_SHOWN_PATH = 160;

/** The address the owner asked for, shortened so a very long link cannot stretch the page. */
export function requestedPath(segments: readonly UrlSegment[] | readonly string[]): string {
  const path = `/${segments.map((segment) => (typeof segment === 'string' ? segment : segment.path)).join('/')}`;
  return path.length > MAX_SHOWN_PATH ? `${path.slice(0, MAX_SHOWN_PATH - 1)}…` : path;
}

/**
 * Unknown address (OBS-H-12 / OBS-M-21, boards W2ObsHNotFound variant 1 and W2ObsMNotFound).
 * No tab is active. Old links never land here: the router redirects them (app.routes.ts); the
 * "It moved" table helps with bookmarks to pages that never existed. The run-not-found variant
 * lives in the run page.
 */
@Component({
  selector: 'obs-not-found-page',
  standalone: true,
  imports: [RouterLink, ButtonComponent, PageComponent, PageHeaderComponent, TableBoxComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-page width="narrow">
      <aura-page-header title="We can't find that page"
        description="The link may be mistyped or very old. Nothing is wrong with Aura." />

      <p class="asked">You asked for <code class="path">{{ path() }}</code>.</p>

      <div class="acts">
        <a auraButton variant="primary" routerLink="/health">Go to Health</a>
        <a auraButton routerLink="/problems/all">See all runs</a>
        <a auraButton variant="ghost" routerLink="/more">Open More</a>
      </div>

      <section class="moved" aria-labelledby="moved-title">
        <h2 id="moved-title">Looking for an old page? It moved</h2>
        <aura-table-box label="Old pages and where they are now">
          <table class="aura-table">
            <thead><tr><th scope="col">Old page</th><th scope="col">Now in</th></tr></thead>
            <tbody>
              @for (page of moved; track page.old) {
                <tr>
                  <td>{{ page.old }}</td>
                  <td>
                    @for (destination of page.destinations; track destination.route; let last = $last) {
                      <a [routerLink]="destination.route">{{ destination.label }}</a>@if (!last) {<span>, </span>}
                    }
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </aura-table-box>
        <p class="note">Old links open their new page by themselves. This page only shows for links that never existed.</p>
      </section>
    </aura-page>
  `,
  styles: [`
    :host { display: block; }
    .asked { color: var(--text-muted); margin: 0; overflow-wrap: anywhere; }
    .path { background: var(--surface-sunken); border-radius: 6px; color: var(--text); font-family: var(--font-mono); font-size: .8125rem; padding: 2px 6px; }
    .acts { display: flex; flex-wrap: wrap; gap: 8px; }
    .moved { display: flex; flex-direction: column; gap: 12px; margin-top: 8px; }
    h2 { color: var(--text); font: var(--text-section); margin: 0; }
    td a { color: var(--accent-text); }
    .note { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    @media (max-width: 760px) { .acts > * { flex: 1 1 100%; } }
  `],
})
export class ObsNotFoundPageComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly segments = toSignal(this.route.url, { initialValue: [] as UrlSegment[] });
  readonly path = computed(() => requestedPath(this.segments()));
  readonly moved = OBS_MOVED_PAGES;
}
