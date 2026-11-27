import { ChangeDetectionStrategy, Component, ElementRef, EventEmitter, Input, Output, ViewChild, computed, effect, signal } from '@angular/core';
import { AuraInputDirective, ButtonComponent, DialogComponent, FieldComponent, StatusMessageComponent } from '@aura/shared/ui';
import { confirmMatches, type ConfirmConfig } from './storage-model';

let nextId = 0;

/**
 * Confirm cleanup (OBS-M-20, OBS-Q-16). Cancel has focus when it opens. With a confirm word,
 * the delete button turns on only when the typed word matches. A failure stays in the dialog.
 */
@Component({
  selector: 'obs-cleanup-confirm-dialog',
  standalone: true,
  imports: [AuraInputDirective, ButtonComponent, DialogComponent, FieldComponent, StatusMessageComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let c = settings();
    <aura-dialog [open]="isOpen()" [title]="c.title" size="sm" role="alertdialog" [dismissible]="!isBusy()" (closed)="cancel()">
      <div class="body">
        @for (line of c.lines; track line) { <p>{{ line }}</p> }
        @if (c.kept) { <p class="kept">{{ c.kept }}</p> }
        @if (failure()) {
          <aura-status-message tone="danger" [title]="c.errorTitle ?? defaultErrorTitle" live="assertive">{{ failure() }}</aura-status-message>
        }
        @if (c.confirmWord !== null && !failure()) {
          <aura-field [label]="'Type ' + c.confirmWord + ' to confirm'" [for]="inputId" [help]="matches() ? null : 'Type ' + c.confirmWord + ' first'">
            <input auraInput [id]="inputId" type="text" autocomplete="off" autocapitalize="off" spellcheck="false"
              [value]="typed()" [disabled]="isBusy()" (input)="setTyped($event)" (keydown.enter)="onEnter($event)" />
          </aura-field>
        }
      </div>
      <div dialogActions>
        <button #cancelButton auraButton type="button" [disabled]="isBusy()" (click)="cancel()">{{ failure() ? 'Close' : c.cancelLabel }}</button>
        @if (!failure()) {
          <button auraButton variant="danger" type="button" [busy]="isBusy()" [disabled]="isBusy() || !matches()" (click)="submit()">
            {{ isBusy() ? c.busyLabel : c.confirmLabel }}
          </button>
        }
      </div>
    </aura-dialog>
  `,
  styles: [`
    :host { display: contents; }
    .body { display: flex; flex-direction: column; gap: var(--space-3); }
    p { margin: 0; }
    .kept { color: var(--text-muted); font: var(--text-meta); }
  `],
})
export class ObsCleanupConfirmDialogComponent {
  // Decorator inputs (not input()) so the JIT test renderer can bind them.
  readonly isOpen = signal(false);
  readonly settings = signal<ConfirmConfig>({ title: '', lines: [], kept: '', confirmWord: null, confirmLabel: 'Delete', busyLabel: 'Deleting…', cancelLabel: 'Cancel' });
  readonly isBusy = signal(false);
  readonly failure = signal<string | null>(null);
  @Input() set open(value: boolean) {
    this.isOpen.set(value);
    // Cancel has focus when the dialog opens (after the native dialog moved focus inside).
    if (value) setTimeout(() => this.cancelButton?.nativeElement.focus(), 0);
  }
  @Input({ required: true }) set config(value: ConfirmConfig) { this.settings.set(value); }
  @Input() set busy(value: boolean) { this.isBusy.set(value); }
  @Input() set error(value: string | null) { this.failure.set(value); }
  @ViewChild('cancelButton', { read: ElementRef }) private cancelButton?: ElementRef<HTMLButtonElement>;
  @Output() readonly confirmed = new EventEmitter<void>();
  @Output() readonly closed = new EventEmitter<void>();

  readonly defaultErrorTitle = "Couldn't start the cleanup";
  readonly inputId = `cleanup-confirm-${nextId++}`;
  readonly typed = signal('');
  readonly matches = computed(() => confirmMatches(this.typed(), this.settings().confirmWord));

  constructor() {
    effect(() => { if (this.isOpen()) this.typed.set(''); });
  }

  setTyped(event: Event): void { this.typed.set((event.target as HTMLInputElement).value); }
  onEnter(event: Event): void { event.preventDefault(); this.submit(); }
  submit(): void { if (!this.isBusy() && this.matches()) this.confirmed.emit(); }
  cancel(): void { if (!this.isBusy()) this.closed.emit(); }
}
