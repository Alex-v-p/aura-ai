import { ChangeDetectionStrategy, Component, DestroyRef, Input, effect, inject, untracked } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { IconComponent, PageComponent, PageHeaderComponent } from '@aura/shared/ui';
import { ObservatoryStore } from '../../observatory-store';
import { ObsRefreshService } from '../../ui/obs-refresh';
import { ObsPartsCatalogueComponent } from './parts-catalogue.component';

/** More › Parts of Aura (OBS-M-02, OBS-M-03): the catalogue of parts and how each one is doing. */
@Component({
  selector: 'obs-parts-page',
  standalone: true,
  imports: [RouterLink, IconComponent, PageComponent, PageHeaderComponent, ObsPartsCatalogueComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-page width="wide">
      <a class="back" routerLink="/more"><aura-icon name="arrow-left" [size]="16" />Back to More</a>
      <aura-page-header
        title="Parts of Aura"
        description="The pieces Aura is made of, which version is running and how each one is doing. Parts with trouble are listed first."
      />
      <obs-parts-catalogue [initialSearch]="search" (searchChange)="syncSearch($event)" />
      <details class="about">
        <summary>About these parts</summary>
        <p>
          A part "has a description" when Aura's code declares what it is, who owns it and what it measures.
          Parts that were only seen in use show their numbers, but there's nothing more to open.
        </p>
        <p>
          Numbers come from the most recent uses Aura recorded. "Slow end" means 1 in 20 uses took this long or longer.
          A part is "having trouble" when more than 1 in 10 uses failed.
        </p>
      </details>
    </aura-page>
  `,
  styles: [`
    :host { display: block; }
    .back { align-items: center; align-self: flex-start; color: var(--text-muted); display: inline-flex; font: var(--text-label); gap: var(--space-1); min-height: 24px; text-decoration: none; }
    .back:hover { color: var(--text); text-decoration: underline; }
    .about { color: var(--text-muted); font: var(--text-meta); max-width: 70ch; }
    .about summary { cursor: pointer; font: var(--text-label); min-height: 24px; }
    .about p { margin: var(--space-2) 0 0; }
  `],
})
export class ObsPartsPageComponent {
  /** `?search=` (withComponentInputBinding), e.g. from Health "Needs a look". Decorator input for the JIT test renderer. */
  @Input() search: string | undefined;

  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly store = inject(ObservatoryStore);
  private readonly refresh = inject(ObsRefreshService);
  private lastRevision: number | null = null;
  private searchTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    // Load the catalogue on enter (the old shell did this for the Components view).
    this.store.refreshCatalog();
    inject(DestroyRef).onDestroy(() => { if (this.searchTimer) clearTimeout(this.searchTimer); });
    // Header Refresh: reload the catalogue in place.
    effect(() => {
      const revision = this.refresh.revision();
      untracked(() => {
        if (this.lastRevision === null) { this.lastRevision = revision; return; }
        if (revision === this.lastRevision) return;
        this.lastRevision = revision;
        void this.store.load().finally(() => this.refresh.settled());
      });
    });
  }

  /** Keep `?search=` in step with the box, 300 ms after typing stops (replaces the history entry). */
  syncSearch(text: string): void {
    const value = text.trim();
    this.search = value || undefined;
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => {
      this.searchTimer = null;
      void this.router.navigate([], { relativeTo: this.route, queryParams: { search: value || null }, queryParamsHandling: 'merge', replaceUrl: true });
    }, 300);
  }
}
