import { A11yModule } from '@angular/cdk/a11y';
import { DOCUMENT, NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy, Component, ElementRef, EventEmitter, Injector, Input, OnChanges, OnDestroy, Output, SimpleChanges,
  afterNextRender, computed, effect, inject, signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { ButtonComponent, IconButtonComponent, IconComponent, SkeletonComponent, type AuraIconName } from '@aura/shared/ui';
import type { CitationPassage, CitationSource } from './citation-models';
import { CitationPassageService } from './citation-passage.service';
import { citationHost, citationOriginLabel, endsMidText, safeCitationUrl, startsMidText } from './citation-text';

let nextPanelId = 0;
/** Loading longer than this shows "Still loading…" (design-summary loading rule). */
const STILL_LOADING_MS = 8000;

/**
 * Side panel (bottom sheet at 760px and below) listing the sources behind an answer or report,
 * with the supporting passage of the active source highlighted in context. The parent owns `open`
 * and `activeKey`. Works inside `aura-drawer` (it stacks above it).
 *
 * `<aura-citations-panel [open]="o" [sources]="s" [activeKey]="k" (activeKeyChange)="k = $event" (closed)="o = false" />`
 */
@Component({
  selector: 'aura-citations-panel',
  standalone: true,
  imports: [A11yModule, NgTemplateOutlet, RouterLink, ButtonComponent, IconButtonComponent, IconComponent, SkeletonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (open) {
      <div class="cp-scrim" aria-hidden="true" (click)="closed.emit()"></div>
      <section class="cp" role="dialog" aria-modal="true" tabindex="-1" [attr.aria-labelledby]="ids.heading" [attr.aria-describedby]="ids.heading + '-count'"
        (keydown.escape)="onEscape($event)" cdkTrapFocus>
        <div class="cp-handle" aria-hidden="true"></div>
        <header class="cp-header">
          <div class="cp-heading">
            <h2 [id]="ids.heading">{{ heading }}</h2>
            <p class="cp-count" [id]="ids.heading + '-count'">{{ countLine() }}</p>
          </div>
          <button auraIconButton type="button" icon="x" aria-label="Close sources" (click)="closed.emit()"></button>
        </header>
        <div class="cp-body">
          @if (numbered().length) {
            <ol class="cp-list" aria-label="Sources">
              @for (source of numbered(); track source.key) {
                <li><ng-container *ngTemplateOutlet="item; context: { $implicit: source, level: 3 }" /></li>
              }
            </ol>
          }
          @if (unnumbered().length) {
            <section class="cp-group" [attr.aria-labelledby]="ids.heading + '-also'">
              <h3 class="cp-group-label" [id]="ids.heading + '-also'">Also used: what Aura remembers</h3>
              <ul class="cp-list">
                @for (source of unnumbered(); track source.key) {
                  <li><ng-container *ngTemplateOutlet="item; context: { $implicit: source, level: 4 }" /></li>
                }
              </ul>
            </section>
          }
          @if (!sourceList().length) { <p class="cp-empty">No sources were used for this {{ subject }}.</p> }
        </div>
      </section>
    }

    <ng-template #item let-source let-level="level">
      @let expanded = isExpanded(source);
      @let state = passageOf(source);
      @let id = itemId(source);
      <article class="cp-item" [class.is-active]="expanded" [attr.data-citation-key]="source.key">
        <div role="heading" [attr.aria-level]="level" class="cp-item-heading">
          <button type="button" class="cp-toggle" [id]="id + '-toggle'" [attr.aria-expanded]="expanded" [attr.aria-controls]="expanded ? id + '-detail' : null"
            (click)="toggle(source)">
            @if (source.number !== null) {
              <span class="cite" aria-hidden="true">{{ source.number }}</span><span class="sr-only">Source {{ source.number }}: </span>
            } @else {
              <span class="cp-tile" aria-hidden="true"><aura-icon [name]="iconOf(source)" [size]="16" /></span>
            }
            <span class="cp-toggle-text">
              <span class="cp-title">{{ titleOf(source, state) }}</span>
              <span class="cp-origin"><aura-icon [name]="iconOf(source)" [size]="14" /><span>{{ originOf(source) }}</span></span>
            </span>
            <aura-icon class="cp-chevron" name="chevron-down" [size]="16" />
          </button>
        </div>
        @if (expanded) {
          <div class="cp-detail" role="region" [id]="id + '-detail'" [attr.aria-labelledby]="id + '-toggle'">
            @switch (state.status) {
              @case ('ready') {
                @if (state.status === 'ready') {
                  <p class="cp-label" [id]="id + '-label'">The part Aura used</p>
                  <blockquote class="cp-quote" [attr.aria-labelledby]="id + '-label'">
                    @if (state.before) { <span class="cp-context">{{ startsMid(state.before) ? '…' : '' }}{{ state.before }} </span> }<mark>{{ state.passage }}</mark>@if (state.after) { <span class="cp-context"> {{ state.after }}{{ endsMid(state.after) ? '…' : '' }}</span> }
                  </blockquote>
                  @if (state.truncated) { <p class="cp-note">Aura shortened what it kept from this page.</p> }
                  @if (state.more?.length) {
                    <details class="cp-more">
                      <summary>More from this page ({{ state.more!.length }})</summary>
                      @for (excerpt of state.more; track $index) { <blockquote class="cp-quote is-plain">{{ excerpt }}</blockquote> }
                    </details>
                  }
                }
              }
              @case ('error') {
                <div class="cp-state is-error" role="alert">
                  <p>Couldn't load this passage. The answer itself isn't affected.</p>
                  <button auraButton type="button" size="sm" icon="refresh" (click)="retry(source)">Try again</button>
                </div>
              }
              @case ('gone') { <p class="cp-state">This source was deleted, so its passage can't be shown.</p> }
              @case ('unavailable') {
                <p class="cp-state">{{ source.inlineState === 'pending' ? 'Aura is still saving this memory.' : "Aura didn't keep a passage for this source." }}</p>
              }
              @default {
                <div class="cp-quote is-loading" aria-busy="true">
                  <aura-skeleton variant="line" [count]="3" />
                  <span class="sr-only">Loading the passage…</span>
                </div>
                @if (stillLoading()) { <p class="cp-note" role="status">Still loading…</p> }
              }
            }

            <div class="cp-actions">
              @switch (source.ref.kind) {
                @case ('file') {
                  <a auraButton size="sm" icon="folder" [routerLink]="['/documents', source.ref.documentId]" (click)="leave()">Open in Library</a>
                }
                @case ('memory') {
                  @if (source.ref.memoryId) {
                    <a auraButton size="sm" icon="brain" [routerLink]="['/memory', source.ref.memoryId]" (click)="leave()">Open memory</a>
                  } @else if (source.ref.candidateId) {
                    <a auraButton size="sm" icon="brain" routerLink="/memory/candidates" [queryParams]="{ candidateId: source.ref.candidateId }" (click)="leave()">Review suggestion</a>
                  }
                }
                @case ('web') {
                  @let url = webUrl(source);
                  @if (url) {
                    <button auraButton type="button" size="sm" icon="external-link" [id]="id + '-open'" [attr.aria-expanded]="warningOpen(source)" [attr.aria-controls]="id + '-warning'"
                      (click)="showWarning(source)">Open web page</button>
                  } @else {
                    <p class="cp-note">Link removed for safety. Aura kept what it read, but the page can't be opened from here.</p>
                  }
                }
              }
            </div>
            @let warnUrl = warningOpen(source) ? webUrl(source) : null;
            @if (warnUrl) {
              <div class="cp-warning" role="group" tabindex="-1" [id]="id + '-warning'" [attr.aria-labelledby]="id + '-warning-title'" [attr.aria-describedby]="id + '-warning-text'">
                <p class="cp-warning-title" [id]="id + '-warning-title'"><aura-icon name="triangle-alert" [size]="16" />You're leaving Aura</p>
                <p>This opens <strong>{{ hostOf(warnUrl) || 'a web page' }}</strong></p>
                <p class="cp-url">{{ warnUrl }}</p>
                <p [id]="id + '-warning-text'">Web pages aren't checked by Aura. Only continue if you trust this site.</p>
                <div class="cp-warning-actions">
                  <button auraButton type="button" size="sm" (click)="cancelWarning(source)">Cancel</button>
                  <a auraButton variant="primary" size="sm" iconEnd="external-link" [href]="warnUrl" target="_blank" rel="noopener noreferrer" (click)="pageOpened(source)">Open page<span class="sr-only"> (opens in a new tab)</span></a>
                </div>
              </div>
            }
          </div>
        }
      </article>
    </ng-template>
  `,
  styles: [`
    :host { display: contents; }
    .sr-only { border: 0; clip: rect(0 0 0 0); height: 1px; margin: -1px; overflow: hidden; padding: 0; position: absolute; white-space: nowrap; width: 1px; }
    .cp-scrim { background: var(--scrim); inset: 0; position: fixed; z-index: 50; }
    .cp { background: var(--surface-raised); border-left: 1px solid var(--border); box-shadow: var(--shadow-md); box-sizing: border-box; color: var(--text); display: flex; flex-direction: column; height: 100dvh; max-width: 92vw; position: fixed; right: 0; top: 0; width: 420px; z-index: 51; }
    .cp:focus { outline: none; }
    .cp:focus-visible { outline: 2px solid var(--focus); outline-offset: -2px; }
    .cp-handle { display: none; }
    .cp-header { align-items: flex-start; border-bottom: 1px solid var(--border); display: flex; flex: 0 0 auto; gap: 12px; justify-content: space-between; padding: 16px 16px 16px 20px; }
    .cp-heading { min-width: 0; padding-top: 6px; }
    h2 { font: var(--text-card-title); font-size: 1.0625rem; margin: 0; overflow-wrap: anywhere; }
    .cp-count { color: var(--text-muted); font: var(--text-meta); margin: 4px 0 0; }
    .cp-body { display: flex; flex: 1 1 auto; flex-direction: column; gap: 20px; min-height: 0; overflow: auto; overscroll-behavior: contain; padding: 16px 16px 24px; }
    .cp-list { display: flex; flex-direction: column; gap: 8px; list-style: none; margin: 0; padding: 0; }
    .cp-group { display: flex; flex-direction: column; gap: 8px; }
    .cp-group-label { color: var(--text-muted); font: var(--text-nav-section); margin: 0 4px; }
    .cp-empty { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    .cp-item { border: 1px solid var(--border); border-radius: var(--r-md); background: var(--surface); scroll-margin: 12px; }
    .cp-item.is-active { border-color: var(--accent); box-shadow: inset 3px 0 0 var(--accent); }
    .is-active .cite { background: var(--accent); color: var(--on-accent); }
    .cp-tile { align-items: center; background: var(--surface-sunken); border-radius: var(--r-sm); color: var(--text-muted); display: flex; flex: 0 0 32px; height: 32px; justify-content: center; width: 32px; }
    .cp-item-heading { margin: 0; }
    .cp-toggle { align-items: flex-start; background: none; border: 0; border-radius: var(--r-md); box-sizing: border-box; color: var(--text); cursor: pointer; display: flex; font: inherit; gap: 10px; min-height: 44px; padding: 12px; text-align: left; width: 100%; }
    .cp-toggle:hover { background: var(--surface-subtle); }
    .cp-toggle:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
    .cp-toggle-text { display: flex; flex: 1 1 auto; flex-direction: column; gap: 2px; min-width: 0; }
    .cp-title { font: var(--text-label); overflow-wrap: anywhere; }
    .cp-origin { align-items: center; color: var(--text-muted); display: inline-flex; font: var(--text-meta); gap: 6px; overflow-wrap: anywhere; }
    .cp-origin aura-icon { flex: 0 0 auto; }
    .cp-chevron { color: var(--text-muted); flex: 0 0 auto; margin-top: 2px; }
    .is-active .cp-chevron { transform: rotate(180deg); }
    .cite { align-items: center; background: var(--accent-subtle); border-radius: 6px; color: var(--accent-text); display: inline-flex; flex: 0 0 auto; font-size: 11px; font-weight: 700; height: 20px; justify-content: center; min-width: 20px; padding: 0 4px; box-sizing: border-box; }
    .cp-detail { display: flex; flex-direction: column; gap: 10px; padding: 0 12px 12px; }
    .cp-label { color: var(--text-muted); font: var(--text-nav-section); margin: 0; }
    .cp-quote { background: var(--surface-subtle); border-left: 3px solid var(--accent); border-radius: var(--r-sm); font: var(--text-body); margin: 0; overflow-wrap: anywhere; padding: 10px 12px; white-space: pre-line; }
    .cp-quote.is-plain { border-left-color: var(--border); color: var(--text); margin-top: 8px; }
    .cp-quote.is-loading { border-left-color: var(--border); }
    .cp-context { color: var(--text-muted); }
    mark { background: var(--accent-subtle); border-radius: 3px; box-decoration-break: clone; -webkit-box-decoration-break: clone; color: var(--text); padding: 0 2px; }
    .cp-note { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    .cp-more summary { border-radius: var(--r-sm); color: var(--accent-text); cursor: pointer; font: var(--text-label); font-size: .8125rem; padding: 4px 0; width: fit-content; }
    .cp-more summary:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
    .cp-state { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    .cp-state.is-error { align-items: flex-start; background: var(--danger-surface); border-radius: var(--r-sm); color: var(--danger-text); display: flex; flex-direction: column; gap: 8px; padding: 10px 12px; }
    .cp-state p { margin: 0; }
    .cp-actions { display: flex; flex-wrap: wrap; gap: 8px; }
    .cp-actions:empty { display: none; }
    .cp-warning { background: var(--warning-surface); border: 1px solid var(--warning); border-radius: var(--r-sm); color: var(--text); display: flex; flex-direction: column; font: var(--text-meta); gap: 6px; padding: 12px; }
    .cp-warning:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
    .cp-warning p { margin: 0; }
    .cp-warning-title { align-items: center; color: var(--warning-text); display: flex; font: var(--text-label); gap: 6px; }
    .cp-url { font-family: var(--font-mono); font-size: .75rem; overflow-wrap: anywhere; word-break: break-all; }
    .cp-warning-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 4px; }
    @media (pointer: coarse) { .cp-more summary { align-items: center; display: flex; min-height: 44px; } }
    @media (max-width: 760px) {
      .cp { border-left: 0; border-radius: var(--r-xl) var(--r-xl) 0 0; border-top: 1px solid var(--border); bottom: 0; height: auto; max-height: 85dvh; max-width: none; top: auto; width: 100%; }
      .cp-handle { align-self: center; background: var(--control-border); border-radius: 999px; display: block; flex: 0 0 auto; height: 4px; margin-top: 8px; width: 36px; }
      .cp-header { padding-top: 8px; }
      .cp-body { padding-bottom: calc(24px + env(safe-area-inset-bottom, 0px)); }
    }
    @keyframes aura-citations-in { from { transform: translateX(24px); opacity: 0; } }
    @keyframes aura-citations-up { from { transform: translateY(24px); opacity: 0; } }
    @media (prefers-reduced-motion: no-preference) {
      .cp { animation: aura-citations-in .2s ease-out; }
      .cp-chevron { transition: transform .15s; }
    }
    @media (prefers-reduced-motion: no-preference) and (max-width: 760px) { .cp { animation-name: aura-citations-up; } }
    @media (forced-colors: active) {
      .cp { border: 1px solid CanvasText; }
      .cp-item, .cp-warning { border-color: CanvasText; }
      .cp-item.is-active { border-color: Highlight; border-width: 2px; }
      mark { background: Mark; color: MarkText; forced-color-adjust: none; }
      .cp-quote { border-left-color: CanvasText; }
    }
  `],
})
export class CitationsPanelComponent implements OnChanges, OnDestroy {
  private readonly document = inject(DOCUMENT);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly passages = inject(CitationPassageService);
  private opener: HTMLElement | null = null;

  protected readonly ids = { heading: `aura-citations-${nextPanelId++}` };
  protected readonly sourceList = signal<ReadonlyArray<CitationSource>>([]);
  private readonly requestedKey = signal<string | null>(null);
  private readonly collapsed = signal(false);
  private readonly warnings = signal<ReadonlySet<string>>(new Set());
  private readonly isOpen = signal(false);
  /** The key last loaded, scrolled to and (on open) focused, so each change happens once. */
  private shownKey: string | null = null;
  /** True after the active passage has been loading for 8 seconds. */
  protected readonly stillLoading = signal(false);

  @Input() set open(value: boolean) { this.isOpen.set(value); }
  get open(): boolean { return this.isOpen(); }
  @Input() set sources(value: ReadonlyArray<CitationSource> | null | undefined) { this.sourceList.set(value ?? []); }
  get sources(): ReadonlyArray<CitationSource> { return this.sourceList(); }
  /** The source to show expanded; falls back to the first source when null or not in the list. */
  @Input() set activeKey(value: string | null) { this.requestedKey.set(value); this.collapsed.set(false); }
  get activeKey(): string | null { return this.requestedKey(); }
  @Input() heading = 'Sources';
  /** What the sources were used for, in the count line: "3 sources for this answer" / "… for this report". */
  @Input() subject: 'answer' | 'report' = 'answer';
  @Output() readonly closed = new EventEmitter<void>();
  @Output() readonly activeKeyChange = new EventEmitter<string>();
  /** "Try again" on a memory source whose `inlineState` is 'error': the caller reloads the memory text. */
  @Output() readonly retryInline = new EventEmitter<CitationSource>();

  protected readonly numbered = computed(() => this.sourceList().filter((source) => source.number !== null));
  protected readonly unnumbered = computed(() => this.sourceList().filter((source) => source.number === null));
  protected readonly activeSourceKey = computed(() => {
    const list = this.sourceList();
    const requested = this.requestedKey();
    if (requested && list.some((source) => source.key === requested)) return requested;
    return (this.numbered()[0] ?? list[0])?.key ?? null;
  });
  /** "3 sources for this answer", "3 sources and 1 memory for this answer", "1 memory for this answer". */
  protected countLine(): string {
    const sources = this.numbered().length;
    const memories = this.unnumbered().length;
    const parts: string[] = [];
    if (sources || !memories) parts.push(`${sources} ${sources === 1 ? 'source' : 'sources'}`);
    if (memories) parts.push(`${memories} ${memories === 1 ? 'memory' : 'memories'}`);
    return `${parts.join(' and ')} for this ${this.subject}`;
  }

  protected readonly startsMid = startsMidText;
  protected readonly endsMid = endsMidText;
  protected readonly hostOf = citationHost;

  /** Status of the expanded passage while the panel is open; drives "Still loading…". */
  private readonly activeStatus = computed(() => {
    if (!this.isOpen() || this.collapsed()) return null;
    const key = this.activeSourceKey();
    const source = this.sourceList().find((item) => item.key === key);
    return source ? this.passages.passage(source)().status : null;
  });

  constructor() {
    effect((onCleanup) => {
      const status = this.activeStatus();
      this.stillLoading.set(false);
      if (status !== 'loading' && status !== 'idle') return;
      const timer = setTimeout(() => this.stillLoading.set(true), STILL_LOADING_MS);
      onCleanup(() => clearTimeout(timer));
    });
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['open']) {
      if (this.open) {
        const active = this.document.activeElement as HTMLElement | null;
        this.opener = active && typeof active.focus === 'function' ? active : null;
        this.collapsed.set(false);
        this.shownKey = null;
        this.showActive({ focus: true, refresh: true });
        return;
      }
      if (!changes['open'].firstChange) {
        this.warnings.set(new Set());
        this.shownKey = null;
        this.restoreFocus();
      }
    }
    // A rebuilt `sources` list or the parent echoing a key the panel already shows must not scroll again.
    if (this.open && (changes['sources'] || changes['activeKey']) && this.activeSourceKey() !== this.shownKey) this.showActive({});
  }

  ngOnDestroy(): void { if (this.open) this.restoreFocus(); }

  protected onEscape(event: Event): void {
    event.stopPropagation();
    this.closed.emit();
  }

  protected isExpanded(source: CitationSource): boolean {
    return !this.collapsed() && source.key === this.activeSourceKey();
  }

  protected toggle(source: CitationSource): void {
    if (source.key === this.activeSourceKey()) {
      this.collapsed.update((value) => !value);
      if (!this.collapsed()) this.passages.load(source);
      return;
    }
    this.requestedKey.set(source.key);
    this.collapsed.set(false);
    this.showActive({ smooth: true });
    this.activeKeyChange.emit(source.key);
  }

  /** A Library or Memory link was followed: close without pulling focus back to the opener the route may replace. */
  protected leave(): void {
    this.opener = null;
    this.closed.emit();
  }

  /** Memory text is the caller's to reload; files and web pages reload here. */
  protected retry(source: CitationSource): void {
    if (source.ref.kind === 'memory') this.retryInline.emit(source);
    else this.passages.retry(source);
  }

  protected passageOf(source: CitationSource): CitationPassage { return this.passages.passage(source)(); }

  protected titleOf(source: CitationSource, passage: CitationPassage): string {
    return (passage.status === 'ready' && source.ref.kind === 'file' && passage.title) || source.title;
  }

  protected originOf(source: CitationSource): string { return citationOriginLabel(source); }

  protected iconOf(source: CitationSource): AuraIconName {
    switch (source.ref.kind) {
      case 'file': return 'file-text';
      case 'web': return 'external-link';
      case 'memory': return 'brain';
      case 'gone': return 'circle-x';
    }
  }

  protected itemId(source: CitationSource): string {
    const index = this.sourceList().indexOf(source);
    return `${this.ids.heading}-item-${index < 0 ? 'x' : index}`;
  }

  protected webUrl(source: CitationSource): string | null {
    return source.ref.kind === 'web' ? safeCitationUrl(source.ref.url) : null;
  }

  protected warningOpen(source: CitationSource): boolean { return this.warnings().has(source.key); }

  /** Shows the "You're leaving Aura" warning and moves focus to it. */
  protected showWarning(source: CitationSource): void {
    if (!this.warningOpen(source)) this.warnings.update((keys) => new Set(keys).add(source.key));
    this.focusById(`${this.itemId(source)}-warning`);
  }

  protected cancelWarning(source: CitationSource): void {
    this.hideWarning(source);
  }

  /** "Open page" was followed: close the warning once the click has opened the new tab. */
  protected pageOpened(source: CitationSource): void {
    setTimeout(() => this.hideWarning(source), 0);
  }

  private hideWarning(source: CitationSource): void {
    this.warnings.update((keys) => { const next = new Set(keys); next.delete(source.key); return next; });
    this.focusById(`${this.itemId(source)}-open`);
  }

  /**
   * Loads the active passage (`refresh`: fetch it again, as on every opening) and scrolls it into
   * view after the next render, once per active key; on open, also moves focus to its header (the
   * focus trap only wraps Tab, so closing after a link click doesn't pull focus back to an opener
   * the new route is about to replace).
   */
  private showActive({ smooth = false, focus = false, refresh = false }: { smooth?: boolean; focus?: boolean; refresh?: boolean }): void {
    const key = this.activeSourceKey();
    this.shownKey = key;
    const source = this.sourceList().find((item) => item.key === key);
    if (source) {
      if (refresh) this.passages.refresh(source);
      else this.passages.load(source);
    }
    afterNextRender(() => {
      const root = this.host.nativeElement;
      const item = source ? root.querySelector<HTMLElement>(`[data-citation-key="${cssEscape(source.key)}"]`) : null;
      if (focus) (item?.querySelector<HTMLElement>('.cp-toggle') ?? root.querySelector<HTMLElement>('button[aria-label="Close sources"]'))?.focus();
      if (item && typeof item.scrollIntoView === 'function') {
        item.scrollIntoView({ block: 'nearest', behavior: smooth && !prefersReducedMotion() ? 'smooth' : 'auto' });
      }
    }, { injector: this.injector });
  }

  private focusById(id: string): void {
    afterNextRender(() => this.document.getElementById(id)?.focus(), { injector: this.injector });
  }

  private restoreFocus(): void {
    const opener = this.opener;
    this.opener = null;
    if (opener?.isConnected) queueMicrotask(() => opener.focus());
  }
}

function prefersReducedMotion(): boolean {
  return typeof matchMedia !== 'function' || matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function cssEscape(value: string): string {
  return typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(value) : value.replace(/["\\]/gu, '\\$&');
}
