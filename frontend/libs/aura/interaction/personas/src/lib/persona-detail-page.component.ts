import { DOCUMENT } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, effect, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { ButtonComponent, EmptyStateComponent, ErrorStateComponent, LoadingStateComponent } from '@aura/shared/ui';
import { PersonaStore } from './persona-store';
import { PersonaListLayoutComponent } from './persona-list-layout.component';
import { PersonaDetailFormComponent } from './persona-detail-form.component';

const SCROLL_TARGETS = new Set(['versions', 'used-by', 'preview']);

/**
 * /personas/:id: the personality opens beside the list on desktop and full screen with an
 * "All personalities" back link on phones. Covers loading, not found, couldn't load and the
 * signed-out / no-access states (the last two through the shared layout). `#versions` and
 * `#used-by` scroll to those sections.
 */
@Component({
  selector: 'aura-persona-detail-page',
  standalone: true,
  imports: [
    RouterLink, ButtonComponent, EmptyStateComponent, ErrorStateComponent, LoadingStateComponent,
    PersonaListLayoutComponent, PersonaDetailFormComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-persona-list-layout view="detail" [selectedId]="profileId()">
      @if (persona()) {
        <!-- Keyed by id: opening another personality mounts a fresh form, so Try it and errors start clean. -->
        @for (current of shownPersona(); track current.id) {
          <aura-persona-detail-form [persona]="current" [readOnly]="false" [usedByLoading]="store.detailLoading()"
            [usedByFailed]="!!store.detailError()" (retryUsedBy)="retry()" />
        }
      } @else if (store.loading() || store.detailLoading()) {
        <aura-loading-state label="Loading this personality…" skeleton="card" [count]="1" />
      } @else if (store.detailErrorStatus() !== 404 && (store.loadFailed() || store.detailError())) {
        <aura-error-state title="Couldn't load this personality" message="We couldn't reach Aura just now. Nothing was changed." (retry)="retry()">
          <a auraButton variant="ghost" size="sm" routerLink="/personas">Back to Personalities</a>
        </aura-error-state>
      } @else {
        <aura-empty-state icon="search" title="We can't find this personality" message="It may have been deleted, or the link is wrong.">
          <a auraButton variant="secondary" icon="arrow-left" routerLink="/personas">Back to Personalities</a>
        </aura-empty-state>
      }
    </aura-persona-list-layout>
  `,
})
export class PersonaDetailPageComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly document = inject(DOCUMENT);
  readonly store = inject(PersonaStore);
  readonly profileId = toSignal(this.route.paramMap.pipe(map((params) => params.get('id') ?? '')), { initialValue: this.route.snapshot.paramMap.get('id') ?? '' });
  private readonly fragment = toSignal(this.route.fragment, { initialValue: this.route.snapshot.fragment });
  readonly persona = computed(() => this.store.find(this.profileId()));
  readonly shownPersona = computed(() => { const persona = this.persona(); return persona ? [persona] : []; });
  private readonly hasPersona = computed(() => !!this.persona());

  constructor() {
    effect(() => {
      const id = this.profileId();
      if (id) { this.store.invalidatePreview(); void this.store.loadDetail(id); }
    });
    effect(() => {
      const fragment = this.fragment();
      if (!this.hasPersona() || !fragment || !SCROLL_TARGETS.has(fragment)) return;
      setTimeout(() => this.document.getElementById(fragment)?.scrollIntoView({ block: 'start' }));
    });
  }

  retry(): void {
    const id = this.profileId();
    if (this.store.loadFailed() || this.store.personas().length === 0) void this.store.load();
    if (id) void this.store.retryDetail(id);
  }
}
