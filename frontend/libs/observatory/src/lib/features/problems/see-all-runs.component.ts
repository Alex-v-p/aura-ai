import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { IconComponent } from '@aura/shared/ui';

/** The "See all runs" card under the Problems lists (links to /problems/all). */
@Component({
  selector: 'obs-see-all-runs',
  standalone: true,
  imports: [RouterLink, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <a class="card" routerLink="/problems/all">
      <span class="icon" aria-hidden="true"><aura-icon name="inbox" [size]="20" /></span>
      <span class="copy">
        <span class="title">See all runs</span>
        <span class="text">Every answer and background job, with filters for status, part of Aura, model, deployment and dates.</span>
      </span>
      <aura-icon class="chevron" name="chevron-right" [size]="18" />
    </a>
  `,
  styles: [`
    :host { display: block; }
    .card { align-items: center; background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-md); color: var(--text); display: flex; gap: var(--space-4); padding: var(--space-4); text-decoration: none; }
    .card:hover { background: var(--surface-subtle); }
    .card:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
    .icon { align-items: center; background: var(--accent-subtle); border-radius: var(--r-sm); color: var(--accent-text); display: inline-flex; flex: 0 0 40px; height: 40px; justify-content: center; }
    .copy { display: flex; flex: 1 1 auto; flex-direction: column; gap: 2px; min-width: 0; }
    .title { font: var(--text-label); font-weight: 650; }
    .text { color: var(--text-muted); font: var(--text-meta); }
    .chevron { color: var(--text-muted); flex: 0 0 auto; }
  `],
})
export class ObsSeeAllRunsComponent {}
