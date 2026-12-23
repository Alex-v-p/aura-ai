import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output } from '@angular/core';
import { IconComponent, type AuraIconName } from './icon.component';

export interface AuraSegmentedOption { value: string; label: string; icon?: AuraIconName; }

let nextSegmentedId = 0;

/**
 * Small set of mutually exclusive choices built on native radios (arrow keys work natively):
 * `<aura-segmented label="View" [options]="views" [value]="view" (valueChange)="view = $event" />`.
 */
@Component({
  selector: 'aura-segmented',
  standalone: true,
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="group" role="radiogroup" [attr.aria-label]="label">
      @for (option of options; track option.value) {
        <label class="option" [class.on]="option.value === value">
          <input type="radio" [name]="name" [value]="option.value" [checked]="option.value === value" (change)="select(option.value)" />
          @if (option.icon) { <aura-icon [name]="option.icon" [size]="16" /> }
          <span>{{ option.label }}</span>
        </label>
      }
    </div>
  `,
  styles: [`
    :host { display: inline-block; max-width: 100%; }
    .group { background: var(--surface-sunken); border: 1px solid var(--border); border-radius: 10px; display: inline-flex; flex-wrap: wrap; gap: 4px; max-width: 100%; padding: 3px; }
    .option { align-items: center; border-radius: 7px; color: var(--text-muted); cursor: pointer; display: inline-flex; font: var(--text-label); font-size: .8125rem; gap: 6px; min-height: 32px; padding: 0 12px; position: relative; transition: background-color .15s, color .15s; }
    .option:hover { color: var(--text); }
    .option.on { background: var(--surface); box-shadow: var(--shadow-sm); color: var(--text); }
    .option:has(input:focus-visible) { outline: 2px solid var(--focus); outline-offset: 2px; }
    input { height: 1px; margin: 0; opacity: 0; position: absolute; width: 1px; }
    @media (pointer: coarse) { .option { min-height: 44px; } }
    @media (prefers-reduced-motion: reduce) { .option { transition: none; } }
    @media (forced-colors: active) { .option.on { outline: 2px solid Highlight; } }
  `],
})
export class SegmentedComponent {
  @Input() options: ReadonlyArray<AuraSegmentedOption> = [];
  @Input() value = '';
  /** Accessible name of the group. */
  @Input({ required: true }) label!: string;
  @Input() name = `aura-segmented-${nextSegmentedId++}`;
  @Output() readonly valueChange = new EventEmitter<string>();

  select(value: string): void {
    if (value === this.value) return;
    this.value = value;
    this.valueChange.emit(value);
  }
}
