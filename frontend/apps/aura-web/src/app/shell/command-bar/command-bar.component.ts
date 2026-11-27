import {
  ChangeDetectionStrategy, Component, ElementRef, EventEmitter, Input, OnChanges, Output, SimpleChanges, ViewChild, booleanAttribute,
  computed, inject, signal,
} from '@angular/core';
import { Router } from '@angular/router';
import {
  AuraInputDirective, DialogComponent, EmptyStateComponent, FieldComponent, IconComponent, SkeletonComponent, type AuraIconName,
} from '@aura/shared/ui';
import { COMMAND_ACTIONS, filterActions, highlightParts, type CommandAction, type HighlightPart } from './command-actions';
import type { CommandResultGroup, CommandResultItem } from './command-models';
import { CommandSearchService } from './command-search.service';

/** Shortest query the search service fans out for. */
const MIN_SEARCH_LENGTH = 2;

let nextCommandBarId = 0;

type CommandRow =
  | { kind: 'action'; action: CommandAction }
  | { kind: 'result'; item: CommandResultItem }
  | { kind: 'retry'; group: CommandResultGroup }
  /** An error Try again can't fix (signed out, no access): plain text, skipped by the arrow keys. */
  | { kind: 'notice'; group: CommandResultGroup }
  | { kind: 'loading'; group: CommandResultGroup };

interface RowView {
  row: CommandRow;
  /** Stable identity (action id, result id, or retry/loading plus group id): the active option follows it as groups load. */
  key: string;
  domId: string;
  /** Position among the rows the arrow keys visit; -1 for the "Searching…" placeholder and error notices. */
  navIndex: number;
  title: string;
  titleParts: HighlightPart[];
  subtitle?: string;
  icon: AuraIconName;
}

interface SectionView {
  id: string;
  headingId: string;
  label: string;
  note?: string;
  rows: RowView[];
}

/**
 * Global search and command bar (design-summary 6a, contracts "Shared UI").
 * The search box is an ARIA combobox that drives one listbox of grouped options; focus stays in the box
 * and `aria-activedescendant` points at the highlighted option. The parent owns `open` and hides it on `(closed)`.
 */
@Component({
  selector: 'aura-command-bar',
  standalone: true,
  imports: [DialogComponent, FieldComponent, AuraInputDirective, IconComponent, EmptyStateComponent, SkeletonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-dialog class="command-dialog" [open]="open" title="Search Aura" size="lg" (closed)="close()">
      <div class="command">
        <aura-field label="Search chats, files and pages" [for]="inputId" hideLabel>
          <div class="search-box">
            <aura-icon class="search-icon" name="search" [size]="18" />
            <input #searchInput auraInput class="search-input" type="search" autocomplete="off" spellcheck="false"
              [id]="inputId" role="combobox" aria-autocomplete="list" [attr.aria-expanded]="expanded()"
              [attr.aria-controls]="expanded() ? listboxId : null" [attr.aria-activedescendant]="activeRow()?.domId ?? null"
              placeholder="Search, or type a page name" [value]="query()"
              (input)="onInput($event)" (keydown)="onKeydown($event)" />
            @if (query()) {
              <button type="button" class="clear-button" aria-label="Clear search" (click)="clearQuery()">
                <aura-icon name="x" [size]="16" />
              </button>
            }
          </div>
        </aura-field>

        <div class="results">
          @if (expanded()) {
          <div class="listbox" role="listbox" [id]="listboxId" aria-label="Results">
            @for (section of sections(); track section.id) {
              <div class="group" role="group" [attr.aria-labelledby]="section.headingId">
                <div class="group-heading" role="presentation" [id]="section.headingId">
                  {{ section.label }}@if (section.note) { <span class="group-note">{{ section.note }}</span> }
                </div>
                @for (view of section.rows; track view.domId) {
                  @switch (view.row.kind) {
                    @case ('loading') {
                      <div class="option status" role="option" aria-disabled="true" aria-selected="false" [id]="view.domId">
                        <aura-skeleton class="status-skeleton" variant="line" /><span class="status-label">Searching…</span>
                      </div>
                    }
                    @case ('notice') {
                      <div class="option status notice" role="option" aria-disabled="true" aria-selected="false" [id]="view.domId">
                        <aura-icon class="danger" name="circle-alert" [size]="16" />
                        <span class="option-text"><span class="option-title">{{ view.title }}</span></span>
                      </div>
                    }
                    @case ('retry') {
                      <!-- Options take no focus or keys of their own: focus stays in the combobox, which handles the arrows and Enter (aria-activedescendant). -->
                      <!-- eslint-disable-next-line @angular-eslint/template/click-events-have-key-events, @angular-eslint/template/interactive-supports-focus -->
                      <div class="option retry" role="option" [id]="view.domId" [attr.aria-selected]="isActive(view)"
                        [class.active]="isActive(view)" (mousedown)="$event.preventDefault()"
                        (mousemove)="hover(view)" (click)="activate(view)">
                        <aura-icon class="danger" name="circle-alert" [size]="16" />
                        <span class="option-text"><span class="option-title">{{ view.title }}</span></span>
                        <span class="retry-label"><aura-icon name="refresh" [size]="16" />Try again</span>
                      </div>
                    }
                    @default {
                      <!-- Options take no focus or keys of their own: focus stays in the combobox, which handles the arrows and Enter (aria-activedescendant). -->
                      <!-- eslint-disable-next-line @angular-eslint/template/click-events-have-key-events, @angular-eslint/template/interactive-supports-focus -->
                      <div class="option" role="option" [id]="view.domId" [attr.aria-selected]="isActive(view)"
                        [class.active]="isActive(view)" (mousedown)="$event.preventDefault()"
                        (mousemove)="hover(view)" (click)="activate(view)">
                        <span class="option-icon"><aura-icon [name]="view.icon" [size]="16" /></span>
                        <span class="option-text">
                          <span class="option-title aura-truncate">@for (part of view.titleParts; track $index) {@if (part.match) {<mark>{{ part.text }}</mark>} @else {<span>{{ part.text }}</span>}}</span>
                          @if (view.subtitle) { <span class="option-subtitle aura-truncate">{{ view.subtitle }}</span> }
                        </span>
                      </div>
                    }
                  }
                }
              </div>
            }
          </div>
          }

          @if (showShortHint()) {
            <p class="hint-text">Type 2 or more letters to search your chats, files and memories.</p>
          }
          @if (showEmpty()) {
            <aura-empty-state icon="search" [headingLevel]="3" [title]="'No results for “' + trimmedQuery() + '”'"
              message="Try a different word, or check the spelling." />
          }
        </div>

        <p class="footer-hint" aria-hidden="true"><kbd>↑</kbd><kbd>↓</kbd> to move · <kbd>Enter</kbd> to open · <kbd>Esc</kbd> to close</p>
        <div class="sr-only" aria-live="polite" aria-atomic="true">{{ announcement() }}</div>
      </div>
    </aura-dialog>
  `,
  styles: [`
    :host { display: contents; }
    .command { display: flex; flex-direction: column; gap: var(--space-3); min-width: 0; }
    .search-box { position: relative; }
    .search-icon { color: var(--text-muted); left: var(--space-3); pointer-events: none; position: absolute; top: 50%; transform: translateY(-50%); }
    .search-input { padding-left: calc(var(--space-3) + 18px + var(--space-2)); padding-right: calc(var(--control-height) + var(--space-1)); width: 100%; }
    .search-input::-webkit-search-cancel-button { display: none; }
    .clear-button { align-items: center; background: none; border: 0; border-radius: var(--r-sm); color: var(--text-muted); cursor: pointer; display: inline-flex; height: var(--control-height); justify-content: center; position: absolute; right: 0; top: 50%; transform: translateY(-50%); width: var(--control-height); }
    .clear-button:hover { color: var(--text); }
    .clear-button:focus-visible { box-shadow: inset 0 0 0 2px var(--focus); outline: none; }
    .results { max-height: min(60dvh, 480px); min-height: 0; overflow-y: auto; overscroll-behavior: contain; }
    .listbox { display: flex; flex-direction: column; gap: var(--space-3); }
    .group { display: flex; flex-direction: column; }
    .group-heading { color: var(--text-muted); font: var(--text-nav-section); padding: var(--space-1) var(--space-3); }
    .group-note { font-weight: 400; margin-left: var(--space-2); }
    .option { align-items: center; border-radius: var(--r-sm); color: var(--text); cursor: pointer; display: flex; gap: var(--space-3); min-height: var(--control-height); padding: var(--space-2) var(--space-3); }
    .option.active { background: var(--accent-subtle); box-shadow: inset 0 0 0 2px var(--focus); }
    .option.status { color: var(--text-muted); cursor: default; font: var(--text-meta); }
    .option.notice { color: var(--text); }
    .status-skeleton { flex: 1; max-width: 240px; min-width: 0; }
    .status-label { flex: none; }
    .option-icon { align-items: center; background: var(--surface-subtle); border-radius: var(--r-sm); color: var(--text-muted); display: inline-flex; flex: none; height: 28px; justify-content: center; width: 28px; }
    .option-text { display: flex; flex: 1; flex-direction: column; min-width: 0; }
    .option-title { font: var(--text-body); }
    .option-subtitle { color: var(--text-muted); font: var(--text-meta); }
    .danger { color: var(--danger-text); flex: none; }
    .retry-label { align-items: center; color: var(--accent-text); display: inline-flex; flex: none; font: var(--text-label); gap: var(--space-1); }
    mark { background: transparent; color: inherit; font-weight: 650; text-decoration: underline; text-underline-offset: 2px; }
    .hint-text { color: var(--text-muted); font: var(--text-meta); margin: var(--space-2) var(--space-3); }
    .footer-hint { border-top: 1px solid var(--border); color: var(--text-muted); font: var(--text-meta); margin: 0; padding-top: var(--space-3); }
    kbd { background: var(--surface-subtle); border: 1px solid var(--border); border-radius: 4px; font: var(--text-meta); font-family: var(--font-sans); margin-right: 2px; padding: 0 var(--space-1); }
    .sr-only { border: 0; clip: rect(0 0 0 0); height: 1px; margin: -1px; overflow: hidden; padding: 0; position: absolute; white-space: nowrap; width: 1px; }
    @media (hover: none), (max-width: 760px) { .footer-hint { display: none; } }
    :host ::ng-deep dialog.size-lg { width: 640px; }
    @media (max-width: 760px) {
      .option { min-height: 56px; }
      :host ::ng-deep dialog.size-lg { border-radius: 0; height: 100dvh; margin: 0; max-height: 100dvh; max-width: 100vw; width: 100vw; }
      .results { max-height: none; }
    }
    @media (forced-colors: active) { .option.active { outline: 2px solid Highlight; } mark { color: MarkText; background: Mark; } }
  `],
})
export class CommandBarComponent implements OnChanges {
  private readonly router = inject(Router);
  private readonly search = inject(CommandSearchService);
  private readonly uid = nextCommandBarId++;
  readonly inputId = `aura-command-input-${this.uid}`;
  readonly listboxId = `aura-command-listbox-${this.uid}`;

  @Input({ transform: booleanAttribute }) open = false;
  @Output() readonly closed = new EventEmitter<void>();
  /** "New chat" was picked: the shell starts a fresh chat the same way as its New chat button. */
  @Output() readonly newChat = new EventEmitter<void>();
  @ViewChild('searchInput', { static: true }) private searchInput?: ElementRef<HTMLInputElement>;

  readonly query = signal('');
  readonly trimmedQuery = computed(() => this.query().trim());
  /** Key of the option the user moved to; null means the first option. Kept by key so loading groups don't shift it. */
  private readonly activeKey = signal<string | null>(null);

  private readonly searching = computed(() => this.trimmedQuery().length >= MIN_SEARCH_LENGTH && this.search.state() !== 'idle');
  private readonly matchedActions = computed(() => filterActions(this.trimmedQuery(), COMMAND_ACTIONS));

  readonly sections = computed<SectionView[]>(() => {
    const query = this.trimmedQuery();
    const sections: SectionView[] = [];
    let navIndex = 0;
    const view = (row: CommandRow, title: string, icon: AuraIconName, subtitle?: string): RowView => {
      const navigable = row.kind !== 'loading' && row.kind !== 'notice';
      const key = rowKey(row);
      return {
        row, title, icon, subtitle, titleParts: highlightParts(title, query),
        key, domId: `aura-command-${this.uid}-option-${key.replace(/[^A-Za-z0-9_-]/g, '_')}`, navIndex: navigable ? navIndex++ : -1,
      };
    };
    const actions = this.matchedActions();
    for (const [id, label] of [['go', 'Go to'], ['action', 'Actions']] as const) {
      const rows = actions.filter((entry) => entry.section === id).map((entry) => view({ kind: 'action', action: entry }, entry.label, entry.icon));
      if (rows.length) sections.push({ id, headingId: `aura-command-${this.uid}-heading-${id}`, label, rows });
    }
    if (this.searching()) {
      for (const group of this.search.groups()) {
        let rows: RowView[];
        if (group.status === 'loading') rows = [view({ kind: 'loading', group }, 'Searching…', 'loader')];
        else if (group.status === 'error') {
          const kind = group.retryable === false ? 'notice' : 'retry';
          rows = [view({ kind, group }, group.message ?? `We couldn't search ${group.label}.`, 'circle-alert')];
        }
        else rows = group.items.map((item) => view({ kind: 'result', item }, item.title, item.icon, item.subtitle));
        if (!rows.length) continue;
        const note = group.status === 'ready' && group.hasMore ? 'Top 5' : undefined;
        sections.push({ id: `search-${group.id}`, headingId: `aura-command-${this.uid}-heading-${group.id}`, label: group.label, note, rows });
      }
    }
    return sections;
  });

  private readonly navRows = computed(() => this.sections().flatMap((section) => section.rows).filter((row) => row.navIndex >= 0));
  readonly activeRow = computed<RowView | null>(() => {
    const rows = this.navRows();
    const key = this.activeKey();
    return rows.find((row) => row.key === key) ?? rows[0] ?? null;
  });
  /** Every section has at least one row, so this is "the listbox has rows"; the listbox only renders then. */
  readonly expanded = computed(() => this.sections().length > 0);

  private readonly resultCount = computed(() => this.search.groups().reduce((total, group) => total + (group.status === 'ready' ? group.items.length : 0), 0));
  private readonly searchSettled = computed(() => this.searching() && this.search.state() === 'ready' && this.search.groups().every((group) => group.status !== 'loading'));

  readonly showShortHint = computed(() => this.trimmedQuery().length > 0 && this.trimmedQuery().length < MIN_SEARCH_LENGTH);
  readonly showEmpty = computed(() => this.searchSettled() && this.matchedActions().length === 0 && this.resultCount() === 0
    && this.search.groups().every((group) => group.status !== 'error'));

  readonly announcement = computed(() => {
    const query = this.trimmedQuery();
    if (!query) return '';
    if (this.searching() && !this.searchSettled()) return 'Searching…';
    const total = this.matchedActions().length + (this.searching() ? this.resultCount() : 0);
    const failed = this.searching() ? this.search.groups().filter((group) => group.status === 'error').length : 0;
    const failures = failed ? ` Some searches didn't finish.` : '';
    if (total === 0 && !failed) return `No results for “${query}”`;
    return `${total} ${total === 1 ? 'result' : 'results'}.${failures}`;
  });

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['open'] && this.open) {
      this.query.set('');
      this.activeKey.set(null);
      this.search.clear();
      // aura-dialog opens in its own change detection; focus the search box once it is shown.
      queueMicrotask(() => { if (this.open) this.searchInput?.nativeElement.focus(); });
    }
  }

  onInput(event: Event): void {
    const value = (event.target as HTMLInputElement).value;
    this.query.set(value);
    this.activeKey.set(null);
    this.search.search(value);
  }

  /** Clear search: back to the empty-query list, focus stays in the box. */
  clearQuery(): void {
    this.query.set('');
    this.activeKey.set(null);
    this.search.clear();
    this.searchInput?.nativeElement.focus();
  }

  onKeydown(event: KeyboardEvent): void {
    const count = this.navRows().length;
    const active = this.activeRow();
    const current = active ? this.navRows().indexOf(active) : 0;
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        if (count) this.moveTo((current + 1) % count);
        break;
      case 'ArrowUp':
        event.preventDefault();
        if (count) this.moveTo((current - 1 + count) % count);
        break;
      // Home/End stay with the input for caret movement (WAI-ARIA editable combobox pattern).
      case 'Enter': {
        const row = this.activeRow();
        if (!row) return;
        event.preventDefault();
        this.activate(row);
        break;
      }
      case 'Escape':
        // Handled here so the native dialog doesn't also fire `cancel`.
        event.preventDefault();
        this.close();
        break;
    }
  }

  isActive(view: RowView): boolean { return this.activeRow()?.domId === view.domId; }

  hover(view: RowView): void { if (view.navIndex >= 0 && !this.isActive(view)) this.activeKey.set(view.key); }

  activate(view: RowView): void {
    const row = view.row;
    if (row.kind === 'loading' || row.kind === 'notice') return;
    if (row.kind === 'retry') { row.group.retry(); return; }
    if (row.kind === 'action' && row.action.run === 'new-chat') {
      this.close();
      this.newChat.emit();
      return;
    }
    const target = row.kind === 'action' ? row.action : row.item;
    const commands = Array.isArray(target.route) ? target.route : [target.route];
    void this.router.navigate(commands, target.queryParams ? { queryParams: target.queryParams } : {});
    this.close();
  }

  close(): void { this.closed.emit(); }

  private moveTo(index: number): void {
    const row = this.navRows()[index];
    this.activeKey.set(row?.key ?? null);
    const id = row?.domId;
    queueMicrotask(() => {
      const element = id ? document.getElementById(id) : null;
      if (element && typeof element.scrollIntoView === 'function') element.scrollIntoView({ block: 'nearest' });
    });
  }
}

function rowKey(row: CommandRow): string {
  switch (row.kind) {
    case 'action': return row.action.id;
    case 'result': return row.item.id;
    case 'retry': return `retry-${row.group.id}`;
    case 'loading': return `loading-${row.group.id}`;
    case 'notice': return `notice-${row.group.id}`;
  }
}
