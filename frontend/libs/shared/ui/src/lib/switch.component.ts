import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output, booleanAttribute } from '@angular/core';

let nextSwitchId = 0;

/**
 * On/off switch: `<aura-switch label="Email me" [checked]="on" (checkedChange)="on = $event" />`.
 * Pass `label` for visible text, or `labelledBy` with the id of existing text.
 */
@Component({
  selector: 'aura-switch',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <button type="button" role="switch" class="track" [id]="buttonId" [class.on]="checked" [attr.aria-checked]="checked" [disabled]="disabled"
      [attr.aria-labelledby]="labelledBy || (label ? labelId : null)" (click)="toggle()"><span class="knob"></span></button>
    @if (label) { <label class="text" [id]="labelId" [for]="buttonId">{{ label }}</label> }
  `,
  styles: [`
    :host { align-items: center; display: inline-flex; gap: 12px; vertical-align: middle; }
    .track { background: var(--control-border); border: 0; border-radius: 999px; cursor: pointer; flex: 0 0 44px; height: 26px; padding: 0; position: relative; transition: background-color .15s; width: 44px; -webkit-tap-highlight-color: transparent; }
    .track::before { content: ''; inset: -7px -2px; position: absolute; }
    .knob { background: var(--surface); border-radius: 999px; box-shadow: var(--shadow-sm); height: 20px; left: 3px; position: absolute; top: 3px; transition: transform .15s ease-out; width: 20px; }
    .track.on { background: var(--accent); }
    .track.on .knob { transform: translateX(18px); }
    .track:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
    .track:disabled { background: var(--disabled); cursor: not-allowed; }
    .track:disabled + .text { color: var(--text-muted); cursor: not-allowed; }
    .text { color: var(--text); cursor: pointer; font: var(--text-body); }
    @media (pointer: coarse) { .track::before { inset: -9px 0; } }
    @media (prefers-reduced-motion: reduce) { .track, .knob { transition: none; } }
    @media (forced-colors: active) { .track { border: 1px solid ButtonText; } .knob { background: ButtonText; } }
  `],
})
export class SwitchComponent {
  private readonly uid = nextSwitchId++;
  readonly labelId = `aura-switch-label-${this.uid}`;
  readonly buttonId = `aura-switch-${this.uid}`;
  @Input({ transform: booleanAttribute }) checked = false;
  @Input({ transform: booleanAttribute }) disabled = false;
  @Input() label?: string;
  @Input() labelledBy?: string;
  @Output() readonly checkedChange = new EventEmitter<boolean>();

  toggle(): void {
    if (this.disabled) return;
    this.checked = !this.checked;
    this.checkedChange.emit(this.checked);
  }
}
