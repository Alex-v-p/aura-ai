import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, EventEmitter, Input, Output, computed, inject, signal } from '@angular/core';
import { ButtonComponent, IconComponent } from '@aura/shared/ui';
import { ObsQualityChangePanelComponent } from './quality-change-panel.component';
import type { GotWorseRow } from './quality-view';

/** How many Got worse rows show before "See all N check sets". */
export const GOT_WORSE_CAP = 3;

function phoneQuery(): MediaQueryList | null {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia('(max-width: 760px)') : null;
}

/**
 * Got worse (OBS-Q-01/02): up to 3 rows, then "See all N check sets" expands in place. The
 * selected row's "what changed" panel sits beside the list on desktop and directly under the
 * selected row on phones (board W2ObsQQualityPhone).
 */
@Component({
  selector: 'obs-quality-got-worse',
  standalone: true,
  imports: [ButtonComponent, IconComponent, ObsQualityChangePanelComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="q-grid" [class.phone]="isPhone()">
      <div class="list-wrap">
        <ul class="list" role="list">
          @for (row of visibleRows(); track row.regressionId) {
            <li>
              <button
                type="button"
                class="rg"
                [class.sel]="row.regressionId === selectedId"
                [attr.aria-expanded]="isPhone() ? row.regressionId === selectedId : null"
                [attr.aria-pressed]="isPhone() ? null : row.regressionId === selectedId"
                [attr.aria-controls]="panelId"
                (click)="choose(row)"
              >
                <aura-icon name="triangle-alert" [size]="18" class="icon" />
                <span class="text">
                  <span class="name">{{ row.title }}</span>
                  <span class="meta">{{ row.meta }}</span>
                </span>
                <span class="change num">
                  <span aria-hidden="true">{{ row.before }} → {{ row.after }}</span>
                  <span class="sr-only">from {{ row.before }} to {{ row.after }}</span>
                </span>
              </button>
              @if (isPhone() && row.regressionId === selectedId) {
                <div class="q-inrow" [id]="panelId">
                  <obs-quality-change-panel [row]="row" />
                </div>
              }
            </li>
          }
        </ul>
        @if (rowList().length > cap && !expanded()) {
          <button auraButton type="button" variant="ghost" size="sm" class="all" (click)="showAll()">
            See all {{ rowList().length }} check sets
          </button>
        }
      </div>
      <p class="sr-only" aria-live="polite">{{ announcement() }}</p>
      @if (!isPhone() && selectedRow(); as row) {
        <div class="side" [id]="panelId">
          <obs-quality-change-panel [row]="row" />
        </div>
      }
    </div>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .q-grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.3fr); gap: var(--space-6); align-items: start; }
    .q-grid.phone { grid-template-columns: minmax(0, 1fr); }
    .list-wrap { border: 1px solid var(--border); border-radius: var(--r-md); overflow: hidden; background: var(--surface); }
    .list { list-style: none; margin: 0; padding: 0; }
    .list li + li { border-top: 1px solid var(--border); }
    .rg { all: unset; box-sizing: border-box; width: 100%; display: flex; align-items: center; gap: var(--space-3); padding: 14px 16px; color: var(--text); cursor: pointer; min-height: 44px; }
    .rg:hover { background: var(--surface-subtle); }
    .rg:focus-visible { outline: 2px solid var(--focus); outline-offset: -2px; }
    .rg.sel { background: var(--accent-subtle); box-shadow: inset 3px 0 0 var(--accent); }
    .icon { color: var(--danger-text); flex: none; }
    .text { display: flex; flex-direction: column; min-width: 0; flex: 1 1 auto; }
    .name { font: var(--text-label); overflow-wrap: anywhere; }
    .meta { font: var(--text-meta); color: var(--text-muted); overflow-wrap: anywhere; }
    .change { font: var(--text-label); color: var(--danger-text); white-space: nowrap; }
    .all { margin: var(--space-2) var(--space-3); }
    .side { border: 1px solid var(--border); border-radius: var(--r-md); background: var(--surface); padding: var(--space-4) var(--space-6); min-width: 0; }
    .q-inrow { border-top: 1px solid var(--border); padding: var(--space-4); background: var(--surface); }
    .num { font-variant-numeric: tabular-nums; }
    .sr-only { position: absolute; width: 1px; height: 1px; margin: -1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0; }
  `],
})
export class ObsQualityGotWorseComponent {
  @Input({ required: true }) set rows(value: ReadonlyArray<GotWorseRow>) { this.rowList.set(value ?? []); }
  get rows(): ReadonlyArray<GotWorseRow> { return this.rowList(); }
  @Input() set selectedId(value: string | null) { this.selected.set(value); }
  get selectedId(): string | null { return this.selected(); }
  @Output() readonly selectRow = new EventEmitter<string>();

  readonly cap = GOT_WORSE_CAP;
  readonly rowList = signal<ReadonlyArray<GotWorseRow>>([]);
  readonly selected = signal<string | null>(null);
  readonly expanded = signal(false);
  readonly isPhone = signal(false);
  readonly panelId = `quality-got-worse-panel-${Math.random().toString(36).slice(2, 9)}`;

  readonly visibleRows = computed(() => {
    const rows = this.rowList();
    if (this.expanded() || rows.length <= this.cap) return rows;
    const visible = rows.slice(0, this.cap);
    const chosen = rows.find((row) => row.regressionId === this.selected());
    return chosen && !visible.includes(chosen) ? [...visible, chosen] : visible;
  });
  readonly announcement = signal('');
  private readonly host = inject(ElementRef<HTMLElement>);
  readonly selectedRow = computed(() => this.rowList().find((row) => row.regressionId === this.selected()) ?? null);

  choose(row: GotWorseRow): void {
    this.selectRow.emit(row.regressionId);
    this.announcement.set(`Showing what changed for ${row.title}.`);
  }

  /** Expands the list and moves focus to the first row that was hidden. */
  showAll(): void {
    this.expanded.set(true);
    setTimeout(() => {
      const rows = (this.host.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('button.rg');
      rows[Math.min(this.cap, rows.length - 1)]?.focus();
    });
  }

  constructor() {
    const query = phoneQuery();
    if (query) {
      this.isPhone.set(query.matches);
      const listener = (event: MediaQueryListEvent) => this.isPhone.set(event.matches);
      query.addEventListener('change', listener);
      inject(DestroyRef).onDestroy(() => query.removeEventListener('change', listener));
    }
  }
}
