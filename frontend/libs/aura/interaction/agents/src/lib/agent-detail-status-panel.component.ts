import { AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, EventEmitter, Input, Output, booleanAttribute, inject } from '@angular/core';
import { ButtonComponent } from '@aura/shared/ui';
import type { AgentStatus } from './agent-models';

/**
 * Inline confirm panel under the assistant's title row (ASST-11, no modal). It takes focus when it
 * opens; Escape or Cancel closes it and the page puts focus back on the switch.
 */
@Component({
  selector: 'aura-agent-detail-status-panel',
  standalone: true,
  imports: [ButtonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(keydown.escape)': 'onEscape($event)' },
  template: `
    <section class="confirm" aria-labelledby="agent-status-confirm-heading" aria-describedby="agent-status-confirm-text">
      <h2 id="agent-status-confirm-heading" tabindex="-1">{{ target === 'disabled' ? 'Turn off' : 'Turn on' }} {{ name }}?</h2>
      <p id="agent-status-confirm-text">
        @if (target === 'disabled') {
          New chats can't pick it, and workflows that use it won't run until you turn it back on. Its chats, history and settings stay.
        } @else {
          It can be picked in new chats again, and workflows that use it can run.
        }
      </p>
      @if (error) { <p class="error" role="alert">{{ error }}</p> }
      <p class="sr-only" role="status">{{ busy ? (target === 'disabled' ? 'Turning off ' : 'Turning on ') + name : '' }}</p>
      <div class="actions">
        <button auraButton type="button" [disabled]="busy" (click)="cancelled.emit()">Cancel</button>
        <button auraButton variant="primary" type="button" [busy]="busy" [disabled]="busy" (click)="confirmed.emit()">{{ confirmLabel }}</button>
      </div>
    </section>
  `,
  styles: [`
    :host { display: block; }
    .confirm { background: var(--surface); border: 1px solid var(--warning); border-radius: var(--r-md); box-shadow: var(--shadow-sm); display: flex; flex-direction: column; gap: var(--space-3); padding: var(--space-4) var(--space-6); }
    h2 { font: var(--text-card-title); margin: 0; overflow-wrap: anywhere; }
    h2:focus { outline: none; }
    h2:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
    p { color: var(--text); font: var(--text-body); margin: 0; max-width: 70ch; }
    .error { color: var(--danger-text); font-weight: 600; }
    .actions { display: flex; flex-wrap: wrap; gap: var(--space-2); justify-content: flex-end; }
    @media (max-width: 760px) { .confirm { padding: var(--space-4); } .actions > * { flex: 1 1 auto; } }
  `],
})
export class AgentDetailStatusPanelComponent implements AfterViewInit {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  @Input() name = '';
  @Input() target: AgentStatus = 'disabled';
  @Input({ transform: booleanAttribute }) busy = false;
  @Input() error: string | null = null;
  @Output() readonly confirmed = new EventEmitter<void>();
  @Output() readonly cancelled = new EventEmitter<void>();

  get confirmLabel(): string {
    if (this.busy) return this.target === 'disabled' ? 'Turning off…' : 'Turning on…';
    if (this.error) return 'Try again';
    return this.target === 'disabled' ? 'Turn off' : 'Turn on';
  }

  ngAfterViewInit(): void {
    this.host.nativeElement.querySelector<HTMLElement>('#agent-status-confirm-heading')?.focus();
  }

  onEscape(event: Event): void {
    if (this.busy) return;
    event.stopPropagation();
    this.cancelled.emit();
  }
}
