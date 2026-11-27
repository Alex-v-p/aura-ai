import { AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, EventEmitter, Input, Output, ViewChild, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ButtonComponent } from '@aura/shared/ui';
import type { PersonaAgentAssignment, PersonaProfile, PersonaStatus } from './persona-models';
import { agentStatusLabel } from './persona-list-support';

const FIRST_SHOWN = 6;

/**
 * Inline confirm panel for turning a personality off or on (PERS-08). Lists the assistants that
 * use it, keeps itself open with an inline retry on failure, and closes on Cancel or Escape
 * (the parent returns focus to the button that opened it).
 */
@Component({
  selector: 'aura-persona-detail-status',
  standalone: true,
  imports: [RouterLink, ButtonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(keydown.escape)': 'onEscape($event)' },
  template: `
    <section class="confirm" aria-labelledby="persona-status-heading" aria-describedby="persona-status-body">
      <h3 #heading id="persona-status-heading" tabindex="-1">{{ turningOff ? 'Turn off' : 'Turn on' }} {{ persona.displayName }}?</h3>
      <p id="persona-status-body" class="body">{{ bodyText }}</p>
      @if (turningOff) {
        @if (persona.assignedAgentCount === 0) {
          <p class="body">No assistants use it.</p>
        } @else {
          <div class="affected">
            <p class="count">{{ persona.assignedAgentCount }} {{ persona.assignedAgentCount === 1 ? 'assistant uses' : 'assistants use' }} it</p>
            <ul [class.scroll]="showAll()">
              @for (agent of shownAgents(); track agent.agentProfileId) {
                <li><a [routerLink]="['/agents', agent.agentProfileId]">{{ agent.displayName }}</a> · {{ statusLabel(agent.status).toLowerCase() }}</li>
              }
            </ul>
            @if (hiddenCount() > 0) {
              <button auraButton variant="ghost" size="sm" type="button" (click)="showAll.set(true)">and {{ hiddenCount() }} more</button>
            } @else if (persona.assignedAgentCount > persona.assignedAgents.length) {
              <p class="note">Showing the first {{ persona.assignedAgents.length }} of {{ persona.assignedAgentCount }}.</p>
            }
          </div>
        }
      }
      @if (error) {
        <p class="error" role="alert">{{ conflict ? 'It was changed somewhere else. The latest version is loaded, so you can try again.' : "Couldn't turn it " + (turningOff ? 'off' : 'on') + '. Try again.' }}</p>
      }
      <div class="actions">
        <button auraButton variant="secondary" type="button" [disabled]="busy" (click)="cancelled.emit()">Cancel</button>
        <button auraButton variant="primary" type="button" [busy]="busy" [disabled]="busy" (click)="confirmed.emit()">{{ confirmLabel }}</button>
      </div>
    </section>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .confirm { background: var(--surface); border: 1px solid var(--control-border); border-radius: var(--r-md); box-shadow: inset 4px 0 0 var(--warning); display: flex; flex-direction: column; gap: 12px; padding: 20px; }
    h3 { font: var(--text-card-title); font-size: 1.125rem; margin: 0; overflow-wrap: anywhere; }
    h3:focus { outline: none; }
    h3:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
    .body, .count, .error { font: var(--text-body); font-size: .875rem; margin: 0; }
    .count { font-weight: 600; }
    .note { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    .error { color: var(--danger-text); }
    .affected { display: flex; flex-direction: column; gap: 4px; }
    ul { display: flex; flex-direction: column; font-size: .875rem; gap: 2px; margin: 0; padding-left: 20px; }
    ul.scroll { max-height: 220px; overflow-y: auto; }
    li { overflow-wrap: anywhere; }
    li a { align-items: center; display: inline-flex; min-height: 24px; }
    .affected button { align-self: flex-start; }
    .actions { display: flex; flex-wrap: wrap; gap: 8px; justify-content: flex-end; }
  `],
})
export class PersonaDetailStatusComponent implements AfterViewInit {
  @Input({ required: true }) persona!: PersonaProfile;
  @Input({ required: true }) nextStatus!: PersonaStatus;
  @Input() busy = false;
  @Input() error = false;
  /** The failure was a version conflict and the latest version has been loaded. */
  @Input() conflict = false;
  @Output() readonly confirmed = new EventEmitter<void>();
  @Output() readonly cancelled = new EventEmitter<void>();
  @ViewChild('heading') private heading?: ElementRef<HTMLHeadingElement>;

  readonly showAll = signal(false);

  get turningOff(): boolean { return this.nextStatus === 'disabled'; }
  get confirmLabel(): string {
    if (this.busy) return this.turningOff ? 'Turning off…' : 'Turning on…';
    if (this.error) return 'Try again';
    return this.turningOff ? 'Turn off' : 'Turn on';
  }
  get bodyText(): string {
    if (!this.turningOff) return 'New assistants can pick it again. Assistants that already use it are not changed.';
    return this.persona.assignedAgentCount > 0
      ? "New assistants can't pick it. Assistants already using it keep it."
      : "New assistants can't pick it.";
  }
  shownAgents(): ReadonlyArray<PersonaAgentAssignment> { return this.showAll() ? this.persona.assignedAgents : this.persona.assignedAgents.slice(0, FIRST_SHOWN); }
  hiddenCount(): number { return this.showAll() ? 0 : Math.max(0, this.persona.assignedAgents.length - FIRST_SHOWN); }
  statusLabel(status: 'active' | 'disabled'): string { return agentStatusLabel(status); }

  ngAfterViewInit(): void { this.heading?.nativeElement.focus(); }

  onEscape(event: Event): void {
    if (this.busy) return;
    event.stopPropagation();
    this.cancelled.emit();
  }
}
