import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output } from '@angular/core';
import { SegmentedComponent, type AuraSegmentedOption } from './segmented.component';

export type ThemePreference = 'system' | 'light' | 'dark';

/**
 * Theme choice: Automatic (follows the device) / Light / Dark.
 * `variant="segmented"` (account menu) or `variant="cards"` (Settings › Appearance, with previews).
 * Pair with AuraThemeService: `[value]="theme.preference()" (preferenceChange)="theme.setPreference($event)"`.
 */
@Component({
  selector: 'aura-theme-select',
  standalone: true,
  imports: [SegmentedComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (variant === 'cards') {
      <fieldset class="cards">
        <legend class="sr-only">{{ label }}</legend>
        @for (option of cardOptions; track option.value) {
          <label class="card" [class.is-selected]="value === option.value">
            <span class="preview" [class]="'preview preview-' + option.value" aria-hidden="true"></span>
            <span class="choice">
              <input type="radio" [name]="name" [value]="option.value" [checked]="value === option.value" (change)="choose(option.value)" />
              <span><span class="choice-label">{{ option.label }}</span><span class="choice-help">{{ option.help }}</span></span>
            </span>
          </label>
        }
      </fieldset>
    } @else {
      <aura-segmented [label]="label" [name]="name" [options]="segmentOptions" [value]="value" (valueChange)="chooseValue($event)" />
    }
  `,
  styles: [`
    :host { display: block; }
    .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
    .cards { border: 0; display: grid; gap: 12px; grid-template-columns: repeat(3, minmax(0, 1fr)); margin: 0; padding: 0; }
    .card { background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-md); cursor: pointer; display: flex; flex-direction: column; gap: 10px; padding: 14px; }
    .card:hover { border-color: var(--control-border); }
    .card.is-selected { border: 2px solid var(--accent); padding: 13px; }
    .card:has(input:focus-visible) { outline: 2px solid var(--focus); outline-offset: 2px; }
    .preview { border: 1px solid var(--border); border-radius: var(--r-sm); display: block; height: 72px; }
    .preview-system { background: linear-gradient(90deg, #fcf9fa 50%, #121012 50%); }
    .preview-light { background: #fcf9fa; }
    .preview-dark { background: #121012; }
    .choice { align-items: flex-start; display: flex; gap: 8px; }
    .choice input { accent-color: var(--accent); flex: 0 0 18px; height: 18px; margin: 1px 0 0; width: 18px; }
    .choice-label { display: block; font-weight: 600; font-size: .875rem; }
    .choice-help { color: var(--text-muted); display: block; font-size: .8125rem; }
    @media (max-width: 560px) { .cards { grid-template-columns: minmax(0, 1fr); } .card { flex-direction: row; align-items: center; } .preview { flex: 0 0 56px; height: 40px; } }
  `],
})
export class ThemeSelectComponent {
  @Input({ required: true }) value: ThemePreference = 'system';
  @Input() variant: 'segmented' | 'cards' = 'segmented';
  @Input() label = 'Theme';
  @Input() name = `aura-theme-${Math.random().toString(36).slice(2, 9)}`;
  @Output() readonly preferenceChange = new EventEmitter<ThemePreference>();
  readonly segmentOptions: ReadonlyArray<AuraSegmentedOption> = [
    { value: 'system', label: 'Auto', icon: 'monitor' },
    { value: 'light', label: 'Light', icon: 'sun' },
    { value: 'dark', label: 'Dark', icon: 'moon' },
  ];
  readonly cardOptions: ReadonlyArray<{ value: ThemePreference; label: string; help: string }> = [
    { value: 'system', label: 'Automatic', help: 'Follows your device' },
    { value: 'light', label: 'Light', help: 'Always light' },
    { value: 'dark', label: 'Dark', help: 'Always dark' },
  ];

  chooseValue(value: string): void { if (value === 'system' || value === 'light' || value === 'dark') this.choose(value); }

  choose(value: ThemePreference): void { if (value !== this.value) this.preferenceChange.emit(value); }
}
