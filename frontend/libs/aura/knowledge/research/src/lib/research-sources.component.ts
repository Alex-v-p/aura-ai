import { ChangeDetectionStrategy, Component, ElementRef, EventEmitter, Input, OnChanges, Output, SimpleChanges, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuraPreferencesService, ButtonComponent, IconComponent } from '@aura/shared/ui';
import { hostOf, safeResearchUrl } from './research-view';
import { researchCitationKey } from './research-citations';

/** One numbered source line in the report drawer. `url` is null when the link was removed for safety. */
export interface ResearchSourceItem {
  readonly id: string;
  readonly number: number;
  readonly label: string;
  readonly url: string | null;
  readonly host: string;
  readonly justAdded: boolean;
}

/** Numbered in API order (report order); only public https links survive `safeResearchUrl`. */
export function researchSourceItems(sources: ReadonlyArray<{ readonly sourceId: string; readonly label: string; readonly url: string }>, justAdded: ReadonlySet<string> = new Set()): ResearchSourceItem[] {
  return sources.map((source, index) => {
    const url = safeResearchUrl(source.url);
    return { id: source.sourceId, number: index + 1, label: source.label, url, host: url ? hostOf(url) : '', justAdded: justAdded.has(source.sourceId) };
  });
}

/**
 * Shared look for the report drawer sections (labels, Advanced, key-value rows, saved card).
 * Used by the running view, the report and the Keep going panel so they read as one drawer.
 */
export const RESEARCH_DRAWER_STYLES = `
  :host { display: block; min-width: 0; }
  .stack { display: flex; flex-direction: column; gap: var(--space-4); min-width: 0; }
  .section { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
  .dlabel { color: var(--text-muted); font: var(--text-nav-section); letter-spacing: .02em; margin: 0; text-transform: uppercase; }
  .head { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
  .head aura-pill { align-self: flex-start; }
  .question { font: var(--text-section); font-size: 1.1875rem; line-height: 1.3; margin: 0; overflow-wrap: anywhere; }
  .question:focus { outline: none; }
  .question:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
  .meta { color: var(--text-muted); font: var(--text-meta); margin: 0; }
  .body-text { font: var(--text-body); font-size: .875rem; margin: 0; overflow-wrap: anywhere; }
  .note { color: var(--text-muted); font: var(--text-meta); margin: 0; }
  .details { background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-md); min-width: 0; }
  .details > summary { align-items: center; border-radius: var(--r-md); cursor: pointer; display: flex; font: var(--text-label); gap: var(--space-2); list-style: none; min-height: 44px; padding: 0 var(--space-4); }
  .details > summary::-webkit-details-marker { display: none; }
  .details > summary .chev { transition: transform .15s; }
  .details[open] > summary .chev { transform: rotate(90deg); }
  .details > summary .hint { color: var(--text-muted); font: var(--text-meta); }
  .details .db { color: var(--text-muted); display: flex; flex-direction: column; font: var(--text-meta); gap: 10px; padding: 0 var(--space-4) var(--space-4); }
  .kv { display: grid; font: var(--text-meta); gap: var(--space-2) var(--space-3); grid-template-columns: minmax(0, 140px) minmax(0, 1fr); margin: 0; }
  .kv dt { color: var(--text-muted); }
  .kv dd { color: var(--text); margin: 0; overflow-wrap: anywhere; }
  .num { font-variant-numeric: tabular-nums; }
  .mono { font-family: var(--font-mono); }
  .saved { align-items: center; background: var(--surface-subtle); border-radius: var(--r-md); display: flex; gap: var(--space-3); min-width: 0; padding: var(--space-3) 14px; }
  .saved .ico { align-items: center; background: var(--accent-subtle); border-radius: var(--r-sm); color: var(--accent-text); display: flex; flex: 0 0 36px; height: 36px; justify-content: center; }
  .saved .grow { min-width: 0; }
  .saved p { color: var(--text-muted); font: var(--text-meta); margin: 0; }
  .saved a, .saved strong { font: var(--text-label); overflow-wrap: anywhere; }
  .saved.unavailable .ico { background: var(--surface-sunken); color: var(--text-muted); }
  a { color: var(--accent-text); }
  a:focus-visible { border-radius: 4px; outline: 2px solid var(--focus); outline-offset: 2px; }
  @media (prefers-reduced-motion: reduce) { .details > summary .chev { transition: none; } }
`;

/**
 * Numbered source list ("SOURCES (9)", "SOURCES SO FAR (6)", "SOURCES READ (3)").
 * With `limit`, the first sources show and "Show all n sources" reveals the rest in place.
 * With `opensPanel` (the report), each title is a button that asks to show the source's passage
 * (`openSource` emits "web:<id>"); otherwise (the running view) titles link to the page.
 */
@Component({
  selector: 'aura-research-sources',
  standalone: true,
  imports: [ButtonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="sources" [attr.aria-labelledby]="headingId">
      <h3 class="dlabel" [id]="headingId">{{ heading }}</h3>
      @if (items.length) {
        <ol class="srcs">
          @for (item of visible(); track item.id) {
            <li [attr.data-source-id]="item.id">
              <span class="n num" aria-hidden="true">{{ item.number }}</span>
              <div class="grow">
                @if (opensPanel) {
                  <button type="button" class="title" aria-haspopup="dialog" [attr.aria-label]="'Source ' + item.number + ': ' + (item.url ? item.label : 'Source unavailable') + '. Show the passage'"
                    (click)="openSource.emit(citationKey(item.id))">{{ item.url ? item.label : 'Source unavailable' }}</button>
                  @if (item.url) {
                    <p class="host"><span class="mono">{{ item.host }}</span>@if (item.justAdded) { · <span class="just">just added</span> }</p>
                  } @else {
                    <p class="host">The link was removed for safety.</p>
                  }
                } @else if (item.url) {
                  <a [href]="item.url" target="_blank" rel="noopener noreferrer"><span class="sr-only">Source {{ item.number }}: </span>{{ item.label }}<span class="sr-only"> (opens in a new tab)</span></a>
                  <p class="host">
                    <span class="mono">{{ item.host }}</span>
                    @if (item.justAdded) { · <span class="just">just added</span> }
                  </p>
                } @else {
                  <span class="unavailable"><span class="sr-only">Source {{ item.number }}: </span>Source unavailable</span>
                  <p class="host">The link was removed for safety.</p>
                }
              </div>
            </li>
          }
        </ol>
        @if (hasMore()) {
          <button auraButton type="button" variant="ghost" size="sm" class="show-all" (click)="showAll()">Show all {{ items.length }} sources</button>
        }
      } @else {
        <p class="empty">{{ emptyText }}</p>
      }
    </section>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .sources { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
    .dlabel { color: var(--text-muted); font: var(--text-nav-section); letter-spacing: .02em; margin: 0; text-transform: uppercase; }
    .srcs { display: flex; flex-direction: column; list-style: none; margin: 0; padding: 0; }
    .srcs li { align-items: flex-start; border-top: 1px solid var(--border); display: flex; font: var(--text-body); font-size: .875rem; gap: 10px; padding: var(--space-2) 0; }
    .srcs li:first-child { border-top: 0; }
    .n { align-items: center; background: var(--surface-sunken); border-radius: 6px; color: var(--text-muted); display: flex; flex: 0 0 22px; font-size: .75rem; font-weight: 700; height: 22px; justify-content: center; }
    .grow { flex: 1 1 auto; min-width: 0; }
    a { color: var(--accent-text); overflow-wrap: anywhere; }
    a:focus-visible { border-radius: 4px; outline: 2px solid var(--focus); outline-offset: 2px; }
    /* Source title that opens the citations panel: reads like the link it replaces. */
    .title { appearance: none; background: none; border: 0; border-radius: 4px; color: var(--accent-text); cursor: pointer; font: inherit; line-height: inherit; margin: 0; max-width: 100%; overflow-wrap: anywhere; padding: 0; position: relative; text-align: left; text-decoration: underline; text-underline-offset: 2px; }
    .title:hover { text-decoration-thickness: 2px; }
    .title:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
    @media (pointer: coarse) { .title::after { content: ''; inset: 50% auto auto 0; min-height: 44px; position: absolute; transform: translateY(-50%); height: 100%; width: 100%; } }
    @media (forced-colors: active) { .title { color: LinkText; } }
    .unavailable { color: var(--text); font-weight: 600; }
    .host { color: var(--text-muted); font-size: .75rem; margin: 2px 0 0; overflow-wrap: anywhere; }
    .mono { font-family: var(--font-mono); }
    .just { color: var(--info-text); font-family: var(--font-sans); font-weight: 600; }
    .num { font-variant-numeric: tabular-nums; }
    .empty { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    .show-all { align-self: flex-start; }
  `],
})
export class ResearchSourcesComponent implements OnChanges {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private static nextId = 0;
  readonly citationKey = researchCitationKey;

  @Input({ required: true }) heading!: string;
  @Input() items: ReadonlyArray<ResearchSourceItem> = [];
  /** Show only this many until "Show all"; null shows every source. */
  @Input() limit: number | null = null;
  @Input() emptyText = 'No sources were collected for this research.';
  /** Titles become buttons that emit `openSource` ("web:<sourceId>") instead of linking out. */
  @Input() opensPanel = false;
  @Output() readonly openSource = new EventEmitter<string>();

  readonly headingId = `research-sources-${ResearchSourcesComponent.nextId++}`;
  private readonly expanded = signal(false);
  private readonly list = signal<ReadonlyArray<ResearchSourceItem>>([]);

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['items']) this.list.set(this.items);
  }

  visible(): ReadonlyArray<ResearchSourceItem> {
    const all = this.list();
    return this.limit === null || this.expanded() ? all : all.slice(0, this.limit);
  }

  hasMore(): boolean { return this.limit !== null && !this.expanded() && this.list().length > this.limit; }

  /** Reveals the rest in place and moves focus to the first newly shown source. */
  showAll(): void {
    const first = this.limit ?? 0;
    this.expanded.set(true);
    queueMicrotask(() => {
      const row = this.host.nativeElement.querySelectorAll<HTMLElement>('.srcs li')[first];
      row?.querySelector<HTMLElement>('a, button')?.focus();
    });
  }
}

/** One row of the Advanced key-value list. */
export interface ResearchAdvancedRow { readonly label: string; readonly value: string; readonly numeric?: boolean }

/**
 * The drawer's "Advanced" disclosure: plain usage rows, ids/versions only with "Show technical
 * details" on, and "Open this task in Tasks".
 */
@Component({
  selector: 'aura-research-advanced',
  standalone: true,
  imports: [IconComponent, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <details class="details">
      <summary><aura-icon class="chev" name="chevron-right" [size]="16" />Advanced</summary>
      <div class="db">
        <dl class="kv">
          @for (row of rows; track row.label) {
            <dt>{{ row.label }}</dt><dd [class.num]="row.numeric">{{ row.value }}</dd>
          }
          @if (preferences.showTechnicalDetails()) {
            <dt>Research ID</dt><dd class="mono">{{ researchId }}</dd>
            <dt>Task ID</dt><dd class="mono">{{ taskId }}</dd>
            <dt>Version</dt><dd class="num">{{ version }}</dd>
          }
        </dl>
        @if (taskId) { <a class="task-link" [routerLink]="['/tasks', taskId]">Open this task in Tasks</a> }
      </div>
    </details>
  `,
  styles: [RESEARCH_DRAWER_STYLES, `.task-link { align-self: flex-start; font: var(--text-meta); min-height: 24px; display: inline-flex; align-items: center; }`],
})
export class ResearchAdvancedComponent {
  readonly preferences = inject(AuraPreferencesService);
  @Input() rows: ReadonlyArray<ResearchAdvancedRow> = [];
  @Input() researchId = '';
  @Input() taskId = '';
  @Input() version = 0;
}
