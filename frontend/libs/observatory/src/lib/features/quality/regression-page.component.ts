import { ChangeDetectionStrategy, Component, DestroyRef, Input, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ButtonComponent, ErrorStateComponent, PageComponent, PageHeaderComponent, SkeletonComponent } from '@aura/shared/ui';
import { ObsRefreshService } from '../../ui/obs-refresh';
import { QualityApi } from './quality-api';
import { ObsQualityBreadcrumbComponent } from './quality-breadcrumb.component';
import { ObsQualityChangePanelComponent } from './quality-change-panel.component';
import { QualityEntryLoader } from './quality-entry-loader';
import { gotWorseRow } from './quality-view';

/** Deep link to one "what changed" panel (OBS-Q-02), /quality/regressions/:regressionId. */
@Component({
  selector: 'obs-quality-regression-page',
  standalone: true,
  imports: [RouterLink, ButtonComponent, ErrorStateComponent, PageComponent, PageHeaderComponent, SkeletonComponent, ObsQualityBreadcrumbComponent, ObsQualityChangePanelComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-page>
      <obs-quality-breadcrumb [items]="crumbs()" />
      @switch (loader.state()) {
        @case ('not-found') {
          <aura-page-header title="We can't find this change" description="It may be older than the last 13 weeks, or the link is incomplete." />
          <div class="acts">
            <a auraButton variant="primary" routerLink="/quality">Back to Quality</a>
            <a auraButton routerLink="/more/experiments/regressions">See all regressions</a>
          </div>
        }
        @case ('error') {
          <aura-page-header title="What changed" />
          <aura-error-state title="Couldn't load this change" message="The Observatory didn't answer. Nothing was lost." (retry)="loader.retry()" />
        }
        @default {
          @if (row(); as current) {
            <aura-page-header [title]="current.title + ': what changed'" [description]="current.meta">
              <a auraButton routerLink="/quality" [queryParams]="{ change: current.regressionId }">Back to Quality</a>
            </aura-page-header>
            <div class="body">
              <obs-quality-change-panel [row]="current" [pageMode]="true" />
            </div>
          } @else {
            <aura-page-header title="What changed" />
            <div class="body" role="status" aria-busy="true" aria-label="Loading this change">
              <aura-skeleton variant="card" [count]="2" />
            </div>
          }
        }
      }
    </aura-page>
  `,
  styles: [`
    :host { display: block; }
    .body { background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-lg); padding: var(--space-6); max-width: 760px; }
    .acts { display: flex; flex-wrap: wrap; gap: var(--space-2); }
    @media (max-width: 760px) { .body { padding: var(--space-4); } }
  `],
})
export class ObsQualityRegressionPageComponent {
  /** Route param (withComponentInputBinding). Decorator input: the vitest JIT renderer only binds those. */
  @Input() set regressionId(value: string) { this.loader.setId(value); }

  readonly loader = new QualityEntryLoader(inject(QualityApi), inject(ObsRefreshService), inject(DestroyRef));
  readonly row = computed(() => {
    const entry = this.loader.entry();
    return entry ? gotWorseRow(entry) : null;
  });
  readonly crumbs = computed(() => [
    { label: 'Quality', link: '/quality' },
    { label: this.row() ? `${this.row()?.title}: what changed` : 'What changed' },
  ]);
}
