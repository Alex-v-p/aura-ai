import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ErrorStateComponent, LoadingStateComponent, PillComponent, TruncateComponent } from '@aura/shared/ui';
import type { PersonaAgentAssignment } from './persona-models';
import { agentStatusLabel } from './persona-list-support';

/** "Used by" section on /personas/:id: the assistants using this personality, each linking to /agents/:id. */
@Component({
  selector: 'aura-persona-detail-used-by',
  standalone: true,
  imports: [RouterLink, ErrorStateComponent, LoadingStateComponent, PillComponent, TruncateComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="used" id="used-by" aria-labelledby="persona-used-by-heading">
      <h3 id="persona-used-by-heading">Used by</h3>
      @if (loading && agents.length === 0) {
        <aura-loading-state label="Loading assistants…" skeleton="line" [count]="2" [slowAfterMs]="0" />
      } @else if (failed && agents.length === 0) {
        <aura-error-state compact [headingLevel]="3" title="Couldn't load which assistants use it." (retry)="retry.emit()" />
      } @else if (agents.length === 0) {
        <p class="muted">No assistants use this yet. Pick it on an assistant's Basics tab.</p>
      } @else {
        <ul class="list">
          @for (agent of agents; track agent.agentProfileId) {
            <li>
              <a [routerLink]="['/agents', agent.agentProfileId]">
                <aura-truncate class="name" [text]="agent.displayName" />
                <aura-pill [tone]="agent.status === 'active' ? 'success' : 'neutral'">{{ statusLabel(agent.status) }}</aura-pill>
              </a>
            </li>
          }
        </ul>
        @if (truncated) {
          <p class="muted">Showing the first {{ agents.length }} of {{ total }}.</p>
        }
      }
    </section>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .used { display: flex; flex-direction: column; gap: 4px; }
    h3 { font: var(--text-card-title); margin: 0 0 4px; }
    .muted { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    .list { list-style: none; margin: 0; padding: 0; }
    .list li + li { border-top: 1px solid var(--border); }
    .list a { align-items: center; color: var(--text); display: flex; gap: 12px; justify-content: space-between; min-height: 44px; padding: 8px 0; text-decoration: none; }
    .list a:hover .name { text-decoration: underline; }
    .name { font: var(--text-label); }
  `],
})
export class PersonaDetailUsedByComponent {
  @Input() agents: ReadonlyArray<PersonaAgentAssignment> = [];
  @Input() total = 0;
  @Input() truncated = false;
  @Input() loading = false;
  @Input() failed = false;
  @Output() readonly retry = new EventEmitter<void>();

  statusLabel(status: 'active' | 'disabled'): string { return agentStatusLabel(status); }
}
