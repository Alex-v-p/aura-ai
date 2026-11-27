import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output, computed, effect, inject, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import {
  AuraInputDirective, AuraToastService, ButtonComponent, DialogComponent, FieldComponent, PillComponent, StatusMessageComponent,
} from '@aura/shared/ui';
import { OperationsWorkspaceStore } from '../operations/operations-workspace.store';
import {
  ACTIVITY_CHARTS_ROUTE, DASHBOARDS_ROUTE, latestDashboards, parseSavedQueryKey, savedQueryKey, validateNewDashboard, type NewDashboardErrors,
} from './alerts-view-models';

/**
 * New dashboard dialog (OBS-M-12, board W2ObsMNewDashboard): a dashboard starts with one panel
 * made from a saved view, as the API does. Field errors sit next to the field, a failed request
 * on top; the input is kept. Success closes the dialog with a toast "… created. Open it".
 */
@Component({
  selector: 'obs-new-dashboard-dialog',
  standalone: true,
  imports: [RouterLink, AuraInputDirective, ButtonComponent, DialogComponent, FieldComponent, PillComponent, StatusMessageComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-dialog
      [open]="openState()"
      title="New dashboard"
      [description]="hasQueries() ? 'A dashboard starts with one panel made from a saved view.' : null"
      [dismissible]="!busy()"
      (closed)="close()"
    >
      @if (!hasQueries()) {
        <aura-status-message tone="info" title="You need a saved view first">
          Each panel shows a saved view. Save a chart in Activity charts, then come back.
        </aura-status-message>
      } @else {
        <form class="form" id="new-dashboard-form" (submit)="submit($event)" novalidate>
          @if (requestError()) {
            <aura-status-message tone="danger" title="Couldn't create the dashboard" live="assertive">Try again in a moment.</aura-status-message>
          }
          <aura-field label="Name" for="new-dashboard-name" [error]="shownErrors().name">
            <input auraInput id="new-dashboard-name" name="name" autocomplete="off" maxlength="120"
              [value]="name()" [disabled]="busy()" (input)="name.set(value($event))" />
          </aura-field>
          <aura-field label="Description" for="new-dashboard-description" optional>
            <input auraInput id="new-dashboard-description" name="description" autocomplete="off" maxlength="400"
              [value]="description()" [disabled]="busy()" (input)="description.set(value($event))" />
          </aura-field>
          <aura-field label="First panel" for="new-dashboard-query" [error]="shownErrors().query">
            <select auraInput id="new-dashboard-query" name="query" [disabled]="busy()" (change)="queryKey.set(value($event))">
              <option value="" [selected]="!queryKey()">Choose a saved view</option>
              @for (option of queryOptions(); track option.key) {
                <option [value]="option.key" [selected]="option.key === queryKey()">{{ option.label }}</option>
              }
            </select>
          </aura-field>
          <p class="hint">Don't see what you need? <a [routerLink]="chartsRoute" (click)="close()">Make a saved view in Activity charts</a></p>
          <div class="gap">
            <span class="gap-title">More panels <aura-pill tone="neutral" [dot]="false">Not available yet</aura-pill></span>
            <span class="hint">You can't add a second panel to your own dashboards yet. Ready-made dashboards already have several.</span>
          </div>
        </form>
      }
      <div dialogActions>
        <button auraButton type="button" variant="secondary" [disabled]="busy()" (click)="close()">Cancel</button>
        @if (hasQueries()) {
          <button auraButton type="submit" form="new-dashboard-form" variant="primary" [busy]="busy()" [disabled]="busy()">
            {{ busy() ? 'Creating…' : 'Create dashboard' }}
          </button>
        } @else {
          <a auraButton variant="primary" [routerLink]="chartsRoute" (click)="close()">Open Activity charts</a>
        }
      </div>
    </aura-dialog>
  `,
  styles: [`
    .form { display: flex; flex-direction: column; gap: var(--space-4); }
    .hint { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    .hint a { color: var(--accent-text); }
    .gap { border-top: 1px solid var(--border); display: flex; flex-direction: column; gap: var(--space-1); padding-top: var(--space-3); }
    .gap-title { align-items: center; display: flex; flex-wrap: wrap; font: var(--text-label); gap: var(--space-2); }
  `],
})
export class ObsNewDashboardDialogComponent {
  private readonly store = inject(OperationsWorkspaceStore);
  private readonly toast = inject(AuraToastService);
  private readonly router = inject(Router);

  // Decorator input/output (not input()/output()): the vitest JIT setup only sees decorator metadata.
  readonly openState = signal(false);
  @Input() set open(value: boolean) { this.openState.set(value); }
  /** Saved view to start from (`savedQueryKey`), e.g. from "Use in a dashboard" in Activity charts. */
  readonly preselectState = signal('');
  @Input() set preselect(value: string | null | undefined) { this.preselectState.set(value ?? ''); }
  @Output() readonly closed = new EventEmitter<void>();
  readonly chartsRoute = ACTIVITY_CHARTS_ROUTE;

  readonly name = signal('');
  readonly description = signal('');
  readonly queryKey = signal('');
  readonly busy = signal(false);
  readonly requestError = signal(false);
  private readonly submitted = signal(false);

  readonly queryOptions = computed(() => (this.store.data().queries?.items ?? []).map((query) => ({
    key: savedQueryKey(query.queryId, query.queryVersion),
    label: query.name,
  })));
  readonly hasQueries = computed(() => this.queryOptions().length > 0);
  private readonly errors = computed<NewDashboardErrors>(() => validateNewDashboard(this.name(), this.queryKey()));
  readonly shownErrors = computed<NewDashboardErrors>(() => (this.submitted() ? this.errors() : { name: null, query: null }));

  constructor() {
    // A fresh dialog each time it opens.
    effect(() => {
      if (!this.openState()) return;
      untracked(() => {
        const preselect = this.preselectState();
        const known = this.queryOptions().some((option) => option.key === preselect);
        this.name.set(''); this.description.set(''); this.queryKey.set(known ? preselect : '');
        this.submitted.set(false); this.requestError.set(false);
      });
    });
  }

  value(event: Event): string { return (event.target as HTMLInputElement | HTMLSelectElement).value; }

  close(): void {
    if (this.busy()) return;
    this.closed.emit();
  }

  async submit(event: Event): Promise<void> {
    event.preventDefault();
    if (this.busy()) return;
    this.submitted.set(true);
    this.requestError.set(false);
    const errors = this.errors();
    const reference = parseSavedQueryKey(this.queryKey());
    if (errors.name || errors.query || !reference) {
      document.getElementById(errors.name ? 'new-dashboard-name' : 'new-dashboard-query')?.focus();
      return;
    }
    const name = this.name().trim();
    this.busy.set(true);
    try {
      await this.store.createDashboard(name, this.description(), reference.queryId, reference.queryVersion);
      this.busy.set(false);
      this.closed.emit();
      this.toast.show({
        message: `Dashboard "${name}" created.`,
        tone: 'success',
        actionLabel: 'Open it',
        action: () => this.openCreated(name),
      });
    } catch {
      this.busy.set(false);
      this.requestError.set(true);
    }
  }

  private openCreated(name: string): void {
    const created = latestDashboards(this.store.data().dashboards?.items ?? [])
      .filter((dashboard) => dashboard.name === name)
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0];
    void this.router.navigateByUrl(created ? `${DASHBOARDS_ROUTE}/${encodeURIComponent(created.dashboardId)}` : DASHBOARDS_ROUTE);
  }
}
