import { ChangeDetectionStrategy, Component, Input } from '@angular/core';
import { RouterLink } from '@angular/router';

export interface QualityCrumb {
  readonly label: string;
  /** Router link; the last crumb (current page) has none. */
  readonly link?: string | readonly unknown[];
  readonly queryParams?: Record<string, string>;
}

/** "Quality › Check history › Using tools, today 06:00". The last item is the current page. */
@Component({
  selector: 'obs-quality-breadcrumb',
  standalone: true,
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <nav aria-label="Breadcrumb">
      <ol>
        @for (item of items; track $index; let last = $last) {
          <li>
            @if (item.link && !last) {
              <a [routerLink]="item.link" [queryParams]="item.queryParams ?? null">{{ item.label }}</a>
              <span class="sep" aria-hidden="true">›</span>
            } @else {
              <span aria-current="page">{{ item.label }}</span>
            }
          </li>
        }
      </ol>
    </nav>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    ol { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-1); list-style: none; margin: 0; padding: 0; font: var(--text-meta); color: var(--text-muted); }
    li { display: inline-flex; align-items: center; gap: var(--space-1); min-width: 0; }
    a { color: var(--accent-text); text-decoration: none; display: inline-flex; align-items: center; min-height: 24px; border-radius: var(--r-sm); }
    a:hover { text-decoration: underline; }
    [aria-current] { overflow-wrap: anywhere; }
    .sep { color: var(--text-muted); }
  `],
})
export class ObsQualityBreadcrumbComponent {
  /** Decorator input: the vitest JIT renderer only binds decorator inputs. */
  @Input({ required: true }) items: ReadonlyArray<QualityCrumb> = [];
}
