import { ChangeDetectionStrategy, Component, ElementRef, EventEmitter, Input, Output, ViewChild, computed, inject, signal } from '@angular/core';
import { filterRunOptions, unknownRunOption, type RunOption } from './compare-view';

/**
 * Searchable run picker (ARIA combobox + listbox). Typing searches titles, status, time and
 * model; the status, time and date of each option stay visible and long titles truncate.
 * Decorator inputs (not `input()`): the vitest JIT renderer only binds decorator metadata.
 */
@Component({
  selector: 'obs-run-picker',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="picker" (focusout)="onFocusOut($event)">
      <label class="label" [for]="pickerId">{{ label }}</label>
      <div class="control" [class.invalid]="invalid" [class.disabled]="disabled">
        <input
          #field
          class="field"
          type="text"
          role="combobox"
          autocomplete="off"
          placeholder="Search or pick a run"
          aria-autocomplete="list"
          [id]="pickerId"
          [value]="inputText()"
          [disabled]="disabled"
          [attr.aria-expanded]="open()"
          [attr.aria-controls]="open() ? listId() : null"
          [attr.aria-activedescendant]="activeOptionId()"
          [attr.aria-invalid]="invalid ? 'true' : null"
          [attr.aria-describedby]="describedBy || null"
          (input)="onInput($event)"
          (focus)="openList()"
          (click)="openList()"
          (keydown)="onKeydown($event)"
        />
        @if (selected(); as option) {
          <span class="selected-meta" aria-hidden="true">{{ option.meta }}</span>
        }
      </div>
      @if (open()) {
        @if (matches().length) {
          <ul class="list" role="listbox" [id]="listId()" [attr.aria-label]="label + ' runs'">
            @for (option of matches(); track option.runId; let index = $index) {
              <li
                role="option"
                class="option"
                tabindex="-1"
                [id]="optionId(index)"
                [class.active]="index === activeIndex()"
                [attr.aria-selected]="option.runId === valueState()"
                (mousedown)="$event.preventDefault()"
                (click)="choose(option)"
                (keydown.enter)="choose(option)"
              >
                <span class="option-title" [attr.title]="option.title">{{ option.title }}</span>
                <span class="option-meta">{{ option.meta }}</span>
              </li>
            }
          </ul>
        } @else {
          <p class="list none" role="status" [id]="listId()">No runs match "{{ query() }}"</p>
        }
      }
    </div>
  `,
  styles: [`
    :host { display: block; min-width: 0; position: relative; }
    .picker { display: grid; gap: var(--space-2); min-width: 0; }
    .label { color: var(--text); font: var(--text-label); }
    .control { align-items: center; background: var(--surface); border: 1px solid var(--control-border); border-radius: var(--r-sm); display: flex; gap: var(--space-2); min-height: var(--control-height, 40px); min-width: 0; padding: 0 var(--space-3); }
    .control:focus-within { outline: 2px solid var(--focus); outline-offset: 1px; }
    .control.invalid { border-color: var(--danger); box-shadow: inset 0 0 0 1px var(--danger); }
    .control.disabled { background: var(--surface-subtle); }
    .field { background: transparent; border: 0; color: var(--text); flex: 1 1 8rem; font: var(--text-body); min-height: 38px; min-width: 0; outline: none; padding: 0; text-overflow: ellipsis; }
    .field::placeholder { color: var(--text-muted); }
    .field:disabled { color: var(--text-muted); cursor: not-allowed; }
    .selected-meta { color: var(--text-muted); flex: 0 1 auto; font: var(--text-meta); min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .list { background: var(--surface-raised); border: 1px solid var(--border); border-radius: var(--r-md); box-shadow: var(--shadow-md); left: 0; list-style: none; margin: var(--space-1) 0 0; max-height: 20rem; overflow-y: auto; padding: var(--space-1); position: absolute; right: 0; top: 100%; z-index: 5; }
    .option { border-radius: var(--r-sm); cursor: pointer; display: grid; gap: 2px; min-height: 44px; padding: var(--space-2) var(--space-3); }
    .option.active, .option:hover { background: var(--surface-subtle); }
    .option[aria-selected='true'] { box-shadow: inset 3px 0 0 var(--accent); }
    .option-title { color: var(--text); font: var(--text-label); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .option-meta { color: var(--text-muted); font: var(--text-meta); }
    .none { color: var(--text-muted); font: var(--text-meta); padding: var(--space-3); }
    @media (max-width: 760px) { .selected-meta { display: none; } }
  `],
})
export class ObsRunPickerComponent {
  @Input({ required: true }) label = '';
  @Input({ required: true }) pickerId = '';
  @Input() set options(value: ReadonlyArray<RunOption>) { this.optionsState.set(value ?? []); }
  @Input() set value(value: string) { this.valueState.set(value ?? ''); }
  @Input() disabled = false;
  @Input() invalid = false;
  @Input() describedBy = '';
  @Output() readonly valueChange = new EventEmitter<string>();

  @ViewChild('field') private field?: ElementRef<HTMLInputElement>;
  private readonly host: ElementRef<HTMLElement> = inject(ElementRef);
  private readonly optionsState = signal<ReadonlyArray<RunOption>>([]);
  readonly valueState = signal('');
  readonly open = signal(false);
  readonly query = signal('');
  readonly typing = signal(false);
  readonly activeIndex = signal(-1);

  readonly selected = computed<RunOption | null>(() => {
    const id = this.valueState();
    if (!id) return null;
    return this.optionsState().find((option) => option.runId === id) ?? unknownRunOption(id);
  });
  readonly inputText = computed(() => (this.typing() ? this.query() : this.selected()?.title ?? ''));
  readonly matches = computed(() => filterRunOptions(this.optionsState(), this.typing() ? this.query() : ''));
  readonly activeOptionId = computed(() => {
    const index = this.activeIndex();
    return this.open() && index >= 0 && index < this.matches().length ? this.optionId(index) : null;
  });

  listId(): string {
    return `${this.pickerId}-list`;
  }

  optionId(index: number): string {
    return `${this.pickerId}-option-${index}`;
  }

  focus(): void {
    this.field?.nativeElement.focus();
  }

  openList(): void {
    if (this.disabled) return;
    this.open.set(true);
    const index = this.matches().findIndex((option) => option.runId === this.valueState());
    this.activeIndex.set(index >= 0 ? index : 0);
  }

  onInput(event: Event): void {
    this.query.set((event.target as HTMLInputElement).value);
    this.typing.set(true);
    this.open.set(true);
    this.activeIndex.set(0);
  }

  onKeydown(event: KeyboardEvent): void {
    const count = this.matches().length;
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        if (!this.open()) { this.openList(); return; }
        if (count) this.activeIndex.set((this.activeIndex() + 1) % count);
        this.revealActive();
        break;
      case 'ArrowUp':
        event.preventDefault();
        if (!this.open()) { this.openList(); return; }
        if (count) this.activeIndex.set((this.activeIndex() - 1 + count) % count);
        this.revealActive();
        break;
      case 'Enter': {
        if (!this.open()) return;
        event.preventDefault();
        const option = this.matches()[this.activeIndex()];
        if (option) this.choose(option);
        break;
      }
      case 'Escape':
        if (this.open()) { event.preventDefault(); this.close(); }
        break;
      default:
        break;
    }
  }

  choose(option: RunOption): void {
    this.valueChange.emit(option.runId);
    this.close();
    this.focus();
  }

  onFocusOut(event: FocusEvent): void {
    const next = event.relatedTarget as Node | null;
    if (next && (event.currentTarget as HTMLElement).contains(next)) return;
    this.close();
  }

  /** Keep the arrow-key option visible in a long list (after the view updates). */
  private revealActive(): void {
    setTimeout(() => {
      const id = this.activeOptionId();
      const option = id ? this.host.nativeElement.querySelector<HTMLElement>(`#${CSS.escape(id)}`) : null;
      option?.scrollIntoView?.({ block: 'nearest' });
    }, 0);
  }

  private close(): void {
    this.open.set(false);
    this.typing.set(false);
    this.query.set('');
    this.activeIndex.set(-1);
  }
}
