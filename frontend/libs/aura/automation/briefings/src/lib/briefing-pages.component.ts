import { ChangeDetectionStrategy, Component, computed, effect, inject, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { ButtonComponent, PageComponent, PageHeaderComponent } from '@aura/shared/ui';
import { AUTOMATIONS_HUB_DESCRIPTION, AUTOMATIONS_HUB_TABS, AUTOMATIONS_HUB_TITLE } from './briefing-format';
import { BriefingDetailComponent } from './briefing-detail.component';
import { BriefingListComponent } from './briefing-list.component';
import { BriefingNewFormComponent } from './briefing-new-form.component';
import { BriefingOccurrenceComponent } from './briefing-occurrence.component';
import { BriefingStore } from './briefing-store';

export type BriefingView =
  | { readonly kind: 'list' }
  | { readonly kind: 'new' }
  | { readonly kind: 'detail'; readonly id: string }
  | { readonly kind: 'occurrence'; readonly id: string; readonly occurrenceId: string };

/**
 * Routed host for `/briefings`, `/briefings/new`, `/briefings/:id` and `/briefings/:id/occurrences/:occurrenceId`.
 * It reads the route and renders the child for it. The list and the form sit under the Automations hub header here;
 * the briefing page and the past-briefing page render their own `aura-page` and header.
 */
@Component({
  selector: 'aura-briefings-page',
  standalone: true,
  imports: [RouterLink, ButtonComponent, PageComponent, PageHeaderComponent, BriefingListComponent, BriefingNewFormComponent, BriefingDetailComponent, BriefingOccurrenceComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './briefing-pages.component.html',
  styleUrl: './briefing-pages.component.css',
})
export class BriefingsPageComponent {
  readonly store = inject(BriefingStore);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  readonly tabs = AUTOMATIONS_HUB_TABS;
  readonly hubTitle = AUTOMATIONS_HUB_TITLE;
  readonly hubDescription = AUTOMATIONS_HUB_DESCRIPTION;

  private readonly params = toSignal(this.route.paramMap, { initialValue: this.route.snapshot.paramMap });
  readonly view = computed((): BriefingView => {
    const params = this.params();
    const id = params.get('id');
    const occurrenceId = params.get('occurrenceId');
    if (id && occurrenceId) return { kind: 'occurrence', id, occurrenceId };
    if (id) return { kind: 'detail', id };
    const path = this.route.snapshot.routeConfig?.path;
    if (path === 'briefings/new' || (path === undefined && this.router.url.split(/[?#]/)[0].endsWith('/new'))) return { kind: 'new' };
    return { kind: 'list' };
  });

  constructor() {
    // Private schedule/occurrence detail is dropped when leaving the detail routes.
    effect(() => { const kind = this.view().kind; untracked(() => { if (kind === 'list' || kind === 'new') this.store.clearDetail(); }); });
  }
}
