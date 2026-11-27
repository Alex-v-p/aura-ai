import { DOCUMENT } from '@angular/common';
import { ChangeDetectionStrategy, Component, Input, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  ButtonComponent, EmptyStateComponent, IconComponent, LoadingStateComponent, NoPermissionComponent,
  PageComponent, PageHeaderComponent, StatePanelComponent, StatusMessageComponent,
} from '@aura/shared/ui';
import { ASSISTANTS_HUB_DESCRIPTION, ASSISTANTS_HUB_TABS, ASSISTANTS_HUB_TITLE } from './assistants-hub';
import { PersonaStore } from './persona-store';
import { PersonaListRowsComponent } from './persona-list-rows.component';
import { personaSessionProblem, personaSignInUrl } from './persona-list-support';
import { PersonaDetailActionTracker, personaForbiddenAction } from './persona-detail-action';

export type PersonaListView = 'list' | 'detail';

/**
 * Frame shared by /personas and /personas/:id: hub header, intro, the list column and the
 * projected right pane. Desktop shows list + pane side by side; at <=760px the list view shows
 * only the list and the detail view shows only the pane with an "All personalities" back link.
 * It also owns the page-wide states: signed out (401), no access (403), list error and empty.
 */
@Component({
  selector: 'aura-persona-list-layout',
  standalone: true,
  imports: [
    RouterLink, ButtonComponent, EmptyStateComponent, IconComponent, LoadingStateComponent, NoPermissionComponent,
    PageComponent, PageHeaderComponent, StatePanelComponent, StatusMessageComponent, PersonaListRowsComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-page>
      <aura-page-header [title]="hubTitle" [description]="hubDescription" [tabs]="hubTabs" tabsLabel="Assistants" activeTab="personas">
        @if (canCreate()) {
          <a auraButton variant="secondary" icon="plus" routerLink="/personas/new">New personality</a>
        }
      </aura-page-header>

      @switch (session()) {
        @case ('signed-out') {
          <aura-state-panel layout="centered" border="solid" icon="lock" title="Your session ended"
            message="Sign in again to see your personalities. Nothing was changed." mode="status">
            <a auraButton variant="primary" [href]="signInHref">Sign in again</a>
            <p class="after-sign-in">You'll come back to this page after signing in.</p>
          </aura-state-panel>
        }
        @case ('forbidden') {
          <aura-no-permission [action]="forbiddenAction()"
            message="Your account doesn't have access. Ask the owner if you need it.">
            <a auraButton variant="secondary" routerLink="/today">Back to Today</a>
          </aura-no-permission>
        }
        @default {
          @if (view === 'list' && store.loadFailed() && !store.loading()) {
            <aura-status-message tone="danger" title="Personalities couldn't load" live="assertive">
              <p class="banner-copy">Nothing changed. Your assistants keep talking the way they did.</p>
              <button auraButton variant="secondary" size="sm" icon="refresh" type="button" (click)="store.load()">Try again</button>
            </aura-status-message>
          } @else if (view === 'list' && !store.loading() && store.personas().length === 0) {
            <aura-empty-state icon="sparkles" title="Give Aura a voice"
              message="A personality sets how an assistant talks: tone, length, what to avoid. Any assistant can use it.">
              <a auraButton variant="primary" icon="plus" routerLink="/personas/new">Create a personality</a>
            </aura-empty-state>
          } @else {
            <p class="intro" [class.hide-phone]="view === 'detail'">How an assistant talks. Change one here and every assistant using it follows.</p>
            <div [class]="'grid view-' + view + (showList() ? '' : ' single')">
              @if (view === 'detail') {
                <a class="back" routerLink="/personas"><aura-icon name="chevron-left" [size]="16" />All personalities</a>
              }
              @if (showList()) {
                <div class="list-col">
                  @if (store.loading() && store.personas().length === 0) {
                    <aura-loading-state label="Loading personalities…" skeleton="row" [count]="4" />
                  } @else {
                    <aura-persona-list-rows [personas]="store.personas()" [selectedId]="selectedId" />
                  }
                </div>
              }
              <div class="pane"><ng-content /></div>
            </div>
          }
        }
      }
    </aura-page>
  `,
  styles: [`
    :host { display: block; }
    .intro { color: var(--text-muted); margin: 0; max-width: 65ch; }
    .banner-copy { margin: 0 0 10px; }
    .after-sign-in { color: var(--text-muted); font: var(--text-meta); margin: 0; width: 100%; }
    .grid { align-items: start; display: grid; gap: 24px; grid-template-columns: 280px minmax(0, 1fr); }
    .grid.single { grid-template-columns: minmax(0, 1fr); }
    .list-col, .pane { min-width: 0; }
    .back { align-items: center; display: none; font: var(--text-label); gap: 6px; min-height: 44px; width: fit-content; }
    @media (max-width: 760px) {
      .grid { gap: 16px; grid-template-columns: minmax(0, 1fr); }
      .view-list .pane { display: none; }
      .view-detail .list-col, .hide-phone { display: none; }
      .view-detail .back { display: inline-flex; }
    }
  `],
})
export class PersonaListLayoutComponent {
  private readonly document = inject(DOCUMENT);
  readonly store = inject(PersonaStore);
  private readonly actions = inject(PersonaDetailActionTracker);
  protected readonly hubTitle = ASSISTANTS_HUB_TITLE;
  protected readonly hubDescription = ASSISTANTS_HUB_DESCRIPTION;
  protected readonly hubTabs = ASSISTANTS_HUB_TABS;

  @Input() set view(value: PersonaListView) { this.viewSignal.set(value); }
  get view(): PersonaListView { return this.viewSignal(); }
  @Input() selectedId: string | null = null;

  private readonly viewSignal = signal<PersonaListView>('list');
  readonly session = computed(() => personaSessionProblem(this.store));
  /** Names what failed: the save / turn off / try it that got a 403, else opening or listing. */
  readonly forbiddenAction = computed(() => personaForbiddenAction(
    { list: this.store.errorStatus(), detail: this.store.detailErrorStatus(), mutation: this.store.lastFailureStatus() },
    this.actions.last(), this.viewSignal(),
  ));
  /** Only a 403 hides New personality; after a failed load or a 401 it still leads somewhere useful. */
  readonly canCreate = computed(() => this.session() !== 'forbidden');
  /** The detail view drops the list column when the list itself could not load (the pane explains). */
  readonly showList = computed(() => this.viewSignal() === 'list' || (!this.store.loadFailed() && (this.store.loading() || this.store.personas().length > 0)));

  /** Sign-in link that brings the person back to this page afterwards. */
  get signInHref(): string {
    const location = this.document.location;
    return personaSignInUrl(location ? location.pathname + location.search : '/personas');
  }
}
