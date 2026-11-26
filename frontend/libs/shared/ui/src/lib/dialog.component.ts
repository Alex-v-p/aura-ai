import {
  ChangeDetectionStrategy, Component, ElementRef, EventEmitter, Input, OnChanges, OnDestroy, OnInit, Output, ViewChild, booleanAttribute,
} from '@angular/core';
import { IconButtonComponent } from './button.component';

let nextDialogId = 0;

/**
 * Modal dialog on native `<dialog>`; the parent owns `open` and closes it on `(closed)`.
 * `<aura-dialog [open]="o" title="Delete file?" (closed)="o = false">Body<div dialogActions>…buttons…</div></aura-dialog>`.
 * Escape, the scrim and the close button emit `closed` when `dismissible`. Focus returns to the opener.
 */
@Component({
  selector: 'aura-dialog',
  standalone: true,
  imports: [IconButtonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <dialog #dialog [class]="'size-' + size" [attr.role]="role === 'alertdialog' ? 'alertdialog' : null" aria-modal="true"
      [attr.aria-labelledby]="titleId" [attr.aria-describedby]="description ? descriptionId : null"
      (cancel)="onCancel($event)" (close)="onNativeClose()">
      <div class="panel">
        <header class="header">
          <h2 class="title" [id]="titleId">{{ title }}</h2>
          @if (dismissible) { <button auraIconButton type="button" class="close" icon="x" label="Close" aria-label="Close" (click)="closed.emit()"></button> }
        </header>
        @if (description) { <p class="description" [id]="descriptionId">{{ description }}</p> }
        <div class="content"><ng-content /></div>
        <div class="actions"><ng-content select="[dialogActions]" /></div>
      </div>
    </dialog>
  `,
  styles: [`
    :host { display: contents; }
    dialog { background: var(--surface-raised); border: 1px solid var(--border); border-radius: var(--r-xl); box-shadow: var(--shadow-md); box-sizing: border-box; color: var(--text); max-height: calc(100dvh - 32px); max-width: calc(100vw - 32px); overflow: auto; padding: 0; width: 520px; }
    dialog.size-sm { width: 440px; }
    dialog.size-lg { width: 720px; }
    dialog:not([open]) { display: none; }
    dialog::backdrop { background: var(--scrim); }
    .panel { display: flex; flex-direction: column; gap: 16px; padding: 24px; }
    .header { align-items: flex-start; display: flex; gap: 12px; justify-content: space-between; }
    .title { font: var(--text-section); margin: 0; overflow-wrap: anywhere; padding-top: 6px; }
    .close { margin: -2px -8px 0 0; }
    .description { color: var(--text-muted); font: var(--text-body); margin: -8px 0 0; }
    .content { font: var(--text-body); min-width: 0; }
    .content:empty { display: none; }
    .actions { display: flex; flex-wrap: wrap; gap: 12px; justify-content: flex-end; }
    .actions:empty { display: none; }
    .actions ::ng-deep [dialogActions] { display: flex; flex-wrap: wrap; gap: 12px; justify-content: flex-end; }
    @media (max-width: 480px) {
      .panel { padding: 20px; }
      .actions, .actions ::ng-deep [dialogActions] { flex-direction: column-reverse; width: 100%; }
      .actions ::ng-deep button, .actions ::ng-deep a { width: 100%; }
    }
    @media (prefers-reduced-motion: no-preference) {
      dialog[open] { animation: aura-dialog-in .16s ease-out; }
      @keyframes aura-dialog-in { from { opacity: 0; transform: translateY(8px); } }
    }
    @media (forced-colors: active) { dialog { border-color: CanvasText; } }
  `],
})
export class DialogComponent implements OnChanges, OnInit, OnDestroy {
  private readonly uid = nextDialogId++;
  readonly titleId = `aura-dialog-title-${this.uid}`;
  readonly descriptionId = `aura-dialog-description-${this.uid}`;
  private opener: HTMLElement | null = null;

  @ViewChild('dialog', { static: true }) private dialogRef?: ElementRef<HTMLDialogElement>;

  @Input({ transform: booleanAttribute }) open = false;
  @Input({ required: true }) title!: string;
  @Input() description?: string | null;
  @Input() size: 'sm' | 'md' | 'lg' = 'md';
  @Input({ transform: booleanAttribute }) dismissible = true;
  @Input() role: 'dialog' | 'alertdialog' = 'dialog';
  @Output() readonly closed = new EventEmitter<void>();

  ngOnInit(): void {
    // Scrim clicks land on the <dialog> itself (the panel fills the box); keyboard users have Escape and the close button.
    this.dialogRef?.nativeElement.addEventListener('click', (event) => this.onDialogClick(event));
    this.sync();
  }
  ngOnChanges(): void { this.sync(); }
  ngOnDestroy(): void { if (this.isShown()) this.hide(); }

  onCancel(event: Event): void {
    event.preventDefault();
    if (this.dismissible) this.closed.emit();
  }

  /** The browser can still close the dialog itself (e.g. repeated Escape); tell the parent. */
  onNativeClose(): void {
    if (this.open) { this.restoreFocus(); this.closed.emit(); }
  }

  onDialogClick(event: MouseEvent): void {
    if (this.dismissible && event.target === this.dialogRef?.nativeElement) this.closed.emit();
  }

  private sync(): void {
    const dialog = this.dialogRef?.nativeElement;
    if (!dialog) return;
    if (this.open && !this.isShown()) {
      this.opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      if (typeof dialog.showModal === 'function') dialog.showModal(); else dialog.setAttribute('open', '');
    } else if (!this.open && this.isShown()) {
      this.hide();
    }
  }

  private isShown(): boolean { return !!this.dialogRef?.nativeElement.hasAttribute('open'); }

  private hide(): void {
    const dialog = this.dialogRef?.nativeElement;
    if (!dialog) return;
    if (typeof dialog.close === 'function') dialog.close(); else dialog.removeAttribute('open');
    this.restoreFocus();
  }

  private restoreFocus(): void {
    const opener = this.opener;
    this.opener = null;
    if (opener?.isConnected) opener.focus();
  }
}
