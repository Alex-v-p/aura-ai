import { ChangeDetectionStrategy, Component, Input, inject } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AuraInputDirective, ButtonComponent, IconComponent, PageComponent, PageHeaderComponent } from '@aura/shared/ui';
import {
  EXPERIMENTS_HUB_ROUTE,
  EXPERIMENTS_OVERVIEW,
  EXPERIMENTS_SECTION_GROUPS,
  experimentsSection,
  type ExperimentsSectionId,
} from './experiments-sections';

/**
 * Page frame for More › Experiments and baselines and its setup pages (OBS-Q-07…28):
 * back link, the page's only h1, then the section list (left on desktop, a "Section" picker on
 * phones) beside the page content.
 *
 * Usage:
 *   <obs-experiments-layout section="baselines" heading="Baselines" description="…">
 *     <a pageActions auraButton variant="primary" routerLink="…">New candidate</a>
 *     …content…
 *   </obs-experiments-layout>
 */
@Component({
  selector: 'obs-experiments-layout',
  standalone: true,
  imports: [RouterLink, PageComponent, PageHeaderComponent, IconComponent, AuraInputDirective, ButtonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-page width="wide">
      <a class="back" [routerLink]="isHub() ? '/more' : hubRoute">
        <aura-icon name="arrow-left" [size]="16" />
        {{ isHub() ? 'Back to More' : 'Back to Experiments and baselines' }}
      </a>
      <aura-page-header
        [eyebrow]="isHub() ? '' : 'Experiments and baselines'"
        [title]="heading"
        [description]="description"
      >
        <ng-content select="[pageActions]" />
      </aura-page-header>

      <div class="layout">
        <nav class="sections" aria-label="Experiments and baselines sections">
          <ul class="group-list">
            <li>
              <a
                class="section-link"
                [routerLink]="overview.route"
                [class.active]="section === 'overview'"
                [attr.aria-current]="section === 'overview' ? 'page' : null"
              >{{ overview.label }}</a>
            </li>
            @for (group of groups; track group.id) {
              <li class="group">
                <span class="group-label" [id]="'exp-group-' + group.id">{{ group.label }}</span>
                <ul [attr.aria-labelledby]="'exp-group-' + group.id">
                  @for (item of group.sections; track item.id) {
                    <li>
                      <a
                        class="section-link"
                        [routerLink]="item.route"
                        [class.active]="section === item.id"
                        [attr.aria-current]="section === item.id ? 'page' : null"
                      >
                        <span>{{ item.label }}</span>
                        @if (badges[item.id]; as badge) { <span class="badge">{{ badge }}</span> }
                      </a>
                    </li>
                  }
                </ul>
              </li>
            }
          </ul>
        </nav>

        <div class="picker">
          <label class="picker-label" for="exp-section-picker">Section</label>
          <div class="picker-row">
          <select #picker auraInput id="exp-section-picker">
            <option [value]="overview.route" [selected]="section === 'overview'">{{ overview.label }}</option>
            @for (group of groups; track group.id) {
              <optgroup [label]="group.label">
                @for (item of group.sections; track item.id) {
                  <option [value]="item.route" [selected]="section === item.id">{{ item.label }}</option>
                }
              </optgroup>
            }
          </select>
          <button auraButton type="button" variant="secondary" (click)="go(picker.value)">Go</button>
          </div>
        </div>

        <div class="content">
          <ng-content />
        </div>
      </div>
    </aura-page>
  `,
  styles: [`
    :host { display: block; }
    .back {
      align-items: center; align-self: flex-start; border-radius: var(--r-sm); color: var(--text-muted);
      display: inline-flex; font: var(--text-label); gap: var(--space-2); margin-bottom: calc(-1 * var(--space-2));
      min-height: 32px; text-decoration: none;
    }
    .back:hover { color: var(--text); text-decoration: underline; }
    .layout { align-items: start; display: grid; gap: var(--space-8); grid-template-columns: 13.5rem minmax(0, 1fr); }
    .content { display: flex; flex-direction: column; gap: var(--space-6); min-width: 0; }
    ul { list-style: none; margin: 0; padding: 0; }
    .sections { position: sticky; top: var(--space-4); }
    .group-list { display: flex; flex-direction: column; gap: var(--space-4); }
    .group ul { display: flex; flex-direction: column; gap: 2px; margin-top: var(--space-1); }
    .group-label {
      color: var(--text-muted); display: block; font: var(--text-nav-section); letter-spacing: .02em;
      padding: 0 var(--space-3); text-transform: uppercase;
    }
    .section-link {
      align-items: center; border-radius: var(--r-sm); color: var(--text); display: flex; font: var(--text-body);
      gap: var(--space-2); justify-content: space-between; min-height: 36px; padding: var(--space-1) var(--space-3);
      text-decoration: none;
    }
    .section-link:hover { background: var(--surface-subtle); }
    .section-link.active { background: var(--accent-subtle); color: var(--accent-text); font-weight: 600; }
    .badge {
      background: var(--info-surface); border-radius: 999px; color: var(--info-text); font: var(--text-meta);
      padding: 0 var(--space-2); white-space: nowrap;
    }
    .picker { display: none; }
    .picker-label { display: block; font: var(--text-label); margin-bottom: var(--space-1); }
    @media (max-width: 760px) {
      .layout { gap: var(--space-4); grid-template-columns: minmax(0, 1fr); }
      .sections { display: none; }
      .picker { display: block; }
      .picker-row { display: flex; gap: var(--space-2); }
      .picker select { flex: 1; min-width: 0; }
    }
    @media (forced-colors: active) {
      .section-link.active { outline: 2px solid CanvasText; }
    }
  `],
})
export class ObsExperimentsLayoutComponent {
  private readonly router = inject(Router);

  // Decorator inputs: the specs render through JIT, which does not register signal inputs.
  /** The active section in the list. */
  @Input() section: ExperimentsSectionId = 'overview';
  /** The page h1. */
  @Input({ required: true }) heading = '';
  @Input() description = '';
  /** Optional short note per section ("1 running"). */
  @Input() badges: Partial<Record<ExperimentsSectionId, string>> = {};

  readonly hubRoute = EXPERIMENTS_HUB_ROUTE;
  readonly overview = EXPERIMENTS_OVERVIEW;
  readonly groups = EXPERIMENTS_SECTION_GROUPS;
  isHub(): boolean { return this.section === 'overview'; }
  current() { return experimentsSection(this.section); }

  /** Phone "Section" picker: navigates only on Go (WCAG 3.2.2, no change of context on select). */
  go(route: string): void {
    if (route && route !== this.current().route) void this.router.navigateByUrl(route);
  }
}
