import {
  AfterContentInit, ChangeDetectionStrategy, Component, Directive, ElementRef, Input, OnChanges, booleanAttribute, inject,
} from '@angular/core';
import { IconComponent } from './icon.component';

/**
 * Form field frame: label above, projected control, help and error below.
 * `<aura-field label="Name" for="name" help="Shown to others"><input auraInput id="name" /></aura-field>`.
 * Wires `aria-describedby` (help, error) and `aria-invalid` onto the control whose id is `for`.
 */
@Component({
  selector: 'aura-field',
  standalone: true,
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <label class="label" [class.sr-only]="hideLabel" [attr.for]="controlId">{{ label }}@if (optional) { <span class="optional">(optional)</span> }</label>
    <ng-content />
    @if (help) { <p class="help" [id]="helpId">{{ help }}</p> }
    @if (error) { <p class="error" [id]="errorId"><aura-icon name="circle-alert" [size]="16" />{{ error }}</p> }
  `,
  styles: [`
    :host { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
    .label { color: var(--text); font: var(--text-label); }
    .optional { color: var(--text-muted); font-weight: 400; }
    .help, .error { font: var(--text-meta); margin: 0; }
    .help { color: var(--text-muted); }
    .error { align-items: flex-start; color: var(--danger-text); display: flex; gap: 6px; }
    .error aura-icon { margin-top: 1px; }
    .sr-only { border: 0; clip: rect(0 0 0 0); height: 1px; margin: -1px; overflow: hidden; padding: 0; position: absolute; white-space: nowrap; width: 1px; }
  `],
})
export class FieldComponent implements AfterContentInit, OnChanges {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private contentReady = false;
  private ownedIds: string[] = [];

  @Input({ required: true }) label!: string;
  /** Id of the projected control. */
  @Input({ required: true }) for!: string;
  get controlId(): string { return this.for; }
  @Input() help?: string | null;
  @Input() error?: string | null;
  @Input({ transform: booleanAttribute }) optional = false;
  @Input({ transform: booleanAttribute }) hideLabel = false;

  get helpId(): string { return `${this.controlId}-help`; }
  get errorId(): string { return `${this.controlId}-error`; }

  ngAfterContentInit(): void { this.contentReady = true; this.wire(); }
  ngOnChanges(): void { if (this.contentReady) this.wire(); }

  private wire(): void {
    const control = Array.from(this.host.nativeElement.querySelectorAll<HTMLElement>('[id]')).find((el) => el.id === this.controlId);
    if (!control) return;
    const ids = [this.help ? this.helpId : null, this.error ? this.errorId : null].filter((id): id is string => !!id);
    const others = (control.getAttribute('aria-describedby') ?? '').split(/\s+/).filter((id) => id && !this.ownedIds.includes(id));
    const describedBy = [...others, ...ids].join(' ');
    if (describedBy) control.setAttribute('aria-describedby', describedBy); else control.removeAttribute('aria-describedby');
    if (this.error) control.setAttribute('aria-invalid', 'true'); else control.removeAttribute('aria-invalid');
    this.ownedIds = [this.helpId, this.errorId];
  }
}

/** Styles a native input, textarea or select (see `.aura-input` in aura-ui.css). */
@Directive({
  selector: 'input[auraInput], textarea[auraInput], select[auraInput]',
  standalone: true,
  host: { class: 'aura-input' },
})
export class AuraInputDirective {}
