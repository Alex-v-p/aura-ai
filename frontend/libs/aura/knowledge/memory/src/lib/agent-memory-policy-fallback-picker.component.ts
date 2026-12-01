import { ChangeDetectionStrategy, Component, ElementRef, EventEmitter, HostListener, Input, Output, ViewChild, booleanAttribute, inject, signal } from '@angular/core';
import { AuraInputDirective, ButtonComponent, IconButtonComponent, IconComponent, SkeletonComponent } from '@aura/shared/ui';
import { filterByName } from './agent-memory-policy-levels';

export interface FallbackAssistantOption { readonly id: string; readonly name: string; readonly detail: string; }

/**
 * "Also read memories saved by": picked assistants as removable chips plus an "Add assistant"
 * popover with search, "N of M match", a checkbox per assistant and Done (ASST-17, ASST-18).
 */
@Component({
  selector: 'aura-agent-memory-policy-fallback-picker',
  standalone: true,
  imports: [AuraInputDirective, ButtonComponent, IconButtonComponent, IconComponent, SkeletonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <span class="label" id="amp-fallback-label">Also read memories saved by</span>
    <div class="chips" role="group" aria-labelledby="amp-fallback-label">
      @for (id of selected; track id) {
        <span class="tag"><span class="tag-name">{{ nameOf(id) }}</span>
          @if (!disabled) { <button auraIconButton type="button" size="sm" icon="x" [attr.aria-label]="'Remove ' + nameOf(id)" (click)="remove(id)"></button> }
        </span>
      } @empty { <span class="none">None</span> }
      @if (!disabled) {
        <span class="anchor">
          <button #trigger auraButton type="button" size="sm" icon="plus" aria-haspopup="dialog" [attr.aria-expanded]="open()" aria-controls="amp-fallback-panel" (click)="toggle()">Add assistant</button>
          @if (open()) {
            <div class="panel" id="amp-fallback-panel" role="dialog" aria-label="Add assistants to read from" (keydown.escape)="close(true)">
              @if (loading) {
                <span class="sr-only" role="status">Loading assistants…</span><div aria-busy="true"><aura-skeleton variant="row" [count]="4" /></div>
              } @else if (failed) {
                <p class="msg">Couldn't load your assistants.</p>
                <div class="foot"><button auraButton type="button" size="sm" (click)="retry.emit()">Try again</button><button auraButton type="button" size="sm" variant="ghost" (click)="close(true)">Close</button></div>
              } @else if (options.length === 0) {
                <p class="msg"><strong>No other assistants</strong><span>Make another assistant first. Then {{ agentName }} can read what it saved.</span></p>
                <div class="foot"><span></span><button auraButton type="button" size="sm" variant="primary" (click)="close(true)">Done</button></div>
              } @else {
                <label class="sr-only" for="amp-fallback-search">Find an assistant</label>
                <div class="search"><aura-icon name="search" [size]="16" /><input #search auraInput id="amp-fallback-search" type="search" placeholder="Find an assistant" autocomplete="off" [value]="query()" (input)="query.set(asValue($event))" /></div>
                <div class="list" role="group" aria-label="Assistants">
                  @for (option of visible(); track option.id) {
                    <label class="opt">
                      <input type="checkbox" [checked]="selected.includes(option.id)" (change)="toggleOption(option.id, asChecked($event))" />
                      <span class="grow"><b>{{ option.name }}</b>@if (option.detail) { <span>{{ option.detail }}</span> }</span>
                    </label>
                  } @empty { <p class="msg">No assistant matches "{{ query().trim() }}".</p> }
                </div>
                <div class="foot">
                  <span class="count" aria-live="polite">{{ query().trim() ? visible().length + ' of ' + options.length + ' match' : selected.length + ' picked' }}</span>
                  <button auraButton type="button" size="sm" variant="primary" (click)="close(true)">Done</button>
                </div>
              }
            </div>
          }
        </span>
      }
    </div>
    <p class="help">It only reads their memories. It never talks to them or passes work on.</p>
  `,
  styles: [`
    :host { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
    .label { color: var(--text); font: var(--text-label); }
    .chips { align-items: center; display: flex; flex-wrap: wrap; gap: 8px; min-width: 0; }
    .tag { align-items: center; background: var(--surface-sunken); border-radius: 999px; color: var(--text); display: inline-flex; font: var(--text-label); font-size: .8125rem; gap: 2px; max-width: 100%; min-height: 32px; padding: 0 4px 0 12px; }
    .tag-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .tag:not(:has(button)) { padding-right: 12px; }
    .none { color: var(--text-muted); font: var(--text-meta); }
    .anchor { display: inline-block; position: relative; }
    .chips { position: relative; }
    .panel { background: var(--surface-raised); border: 1px solid var(--border); border-radius: var(--r-md); box-shadow: var(--shadow-md); box-sizing: border-box; display: flex; flex-direction: column; gap: 8px; left: 0; margin-top: 6px; padding: 8px; position: absolute; top: 100%; width: min(360px, calc(100vw - 48px)); z-index: 20; }
    .search { align-items: center; display: flex; position: relative; }
    .search aura-icon { color: var(--text-muted); left: 12px; pointer-events: none; position: absolute; }
    .search input { padding-left: 36px; width: 100%; }
    .list { display: flex; flex-direction: column; gap: 2px; max-height: 280px; overflow: auto; }
    .opt { align-items: flex-start; border-radius: var(--r-sm); cursor: pointer; display: flex; gap: 10px; min-height: 44px; padding: 10px 12px; box-sizing: border-box; }
    .opt:hover { background: var(--surface-subtle); }
    .opt input { accent-color: var(--accent); flex: 0 0 18px; height: 18px; margin: 2px 0 0; width: 18px; }
    .grow { display: flex; flex: 1 1 auto; flex-direction: column; min-width: 0; }
    .grow b { font: var(--text-label); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .grow span, .msg span { color: var(--text-muted); font: var(--text-meta); }
    .msg { display: flex; flex-direction: column; font: var(--text-body); font-size: .875rem; gap: 4px; margin: 0; padding: 8px 4px; }
    .foot { align-items: center; border-top: 1px solid var(--border); display: flex; gap: 8px; justify-content: space-between; padding-top: 8px; }
    .count { color: var(--text-muted); font: var(--text-meta); font-variant-numeric: tabular-nums; }
    .help { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    @media (max-width: 760px) {
      .anchor { position: static; }
      .panel { left: 0; right: 0; width: auto; }
    }
    .sr-only { border: 0; clip: rect(0 0 0 0); height: 1px; margin: -1px; overflow: hidden; padding: 0; position: absolute; white-space: nowrap; width: 1px; }
  `],
})
export class AgentMemoryPolicyFallbackPickerComponent {
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef);
  @Input() options: ReadonlyArray<FallbackAssistantOption> = [];
  @Input() selected: ReadonlyArray<string> = [];
  /** Names for picked ids, including assistants that are no longer listed. */
  @Input() names: Readonly<Record<string, string>> = {};
  @Input() agentName = 'this assistant';
  @Input({ transform: booleanAttribute }) loading = false;
  @Input({ transform: booleanAttribute }) failed = false;
  @Input({ transform: booleanAttribute }) disabled = false;
  @Output() readonly selectedChange = new EventEmitter<ReadonlyArray<string>>();
  @Output() readonly retry = new EventEmitter<void>();
  @ViewChild('trigger', { read: ElementRef }) private trigger?: ElementRef<HTMLButtonElement>;
  @ViewChild('search') private set searchInput(ref: ElementRef<HTMLInputElement> | undefined) { if (ref && this.focusSearch) { this.focusSearch = false; ref.nativeElement.focus(); } }
  private focusSearch = false;
  readonly open = signal(false);
  readonly query = signal('');

  visible(): ReadonlyArray<FallbackAssistantOption> { return filterByName(this.options, this.query()); }
  nameOf(id: string): string { return this.names[id] ?? this.options.find((option) => option.id === id)?.name ?? (this.loading ? 'Loading…' : 'Unknown assistant'); }
  asValue(event: Event): string { return (event.target as HTMLInputElement).value; }
  asChecked(event: Event): boolean { return (event.target as HTMLInputElement).checked; }

  toggle(): void { if (this.open()) this.close(false); else { this.query.set(''); this.focusSearch = true; this.open.set(true); } }
  close(restoreFocus: boolean): void {
    if (!this.open()) return;
    this.open.set(false);
    if (restoreFocus) queueMicrotask(() => this.trigger?.nativeElement.focus());
  }
  toggleOption(id: string, checked: boolean): void {
    const next = checked ? (this.selected.includes(id) ? this.selected : [...this.selected, id]) : this.selected.filter((item) => item !== id);
    this.selectedChange.emit(next);
  }
  remove(id: string): void { this.selectedChange.emit(this.selected.filter((item) => item !== id)); }

  @HostListener('document:pointerdown', ['$event'])
  onDocumentPointer(event: Event): void {
    if (!this.open()) return;
    const anchor = this.element.nativeElement.querySelector('.anchor');
    if (anchor && event.target instanceof Node && !anchor.contains(event.target)) this.close(false);
  }
}
