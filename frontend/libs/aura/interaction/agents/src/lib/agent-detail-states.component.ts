import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ButtonComponent, EmptyStateComponent, NoPermissionComponent, SkeletonComponent, StatusMessageComponent } from '@aura/shared/ui';
import type { AgentDetailView } from './agent-detail-state';

/**
 * Everything the assistant page shows when there is no assistant to edit: loading skeleton
 * (ASST-09), not found / couldn't load (ASST-10), session ended / no access (ASST-23).
 */
@Component({
  selector: 'aura-agent-detail-states',
  standalone: true,
  imports: [ButtonComponent, EmptyStateComponent, NoPermissionComponent, RouterLink, SkeletonComponent, StatusMessageComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @switch (view) {
      @case ('loading') {
        <span class="sr-only" role="status">Loading this assistant…</span>
        <div class="loading" aria-busy="true">
          <div class="card">
            <aura-skeleton width="20%" height="12px" />
            <aura-skeleton variant="block" height="40px" />
            <aura-skeleton width="25%" height="12px" />
            <aura-skeleton variant="block" height="40px" />
            <aura-skeleton variant="block" height="96px" />
          </div>
        </div>
      }
      @case ('not-found') {
        <aura-empty-state icon="search" title="We can't find this assistant" message="It may have been deleted, or the link is wrong.">
          <a auraButton routerLink="/agents" icon="arrow-left">Back to Assistants</a>
        </aura-empty-state>
      }
      @case ('unavailable') {
        <aura-status-message tone="danger" title="Assistant details are unavailable" live="assertive">
          <p class="message">We couldn't reach Aura just now. Nothing was changed.</p>
          <div class="actions">
            <button auraButton size="sm" type="button" icon="refresh" (click)="retry.emit()">Try again</button>
            <a auraButton size="sm" variant="ghost" routerLink="/agents">Back to Assistants</a>
          </div>
        </aura-status-message>
      }
      @case ('signed-out') {
        <aura-empty-state icon="lock" title="Your session ended" message="Sign in again to see your assistants. Nothing was changed.">
          <a auraButton variant="primary" [href]="signInHref">Sign in again</a>
          <p class="note">You'll come back to this page after signing in.</p>
        </aura-empty-state>
      }
      @case ('forbidden') {
        <aura-no-permission action="view or change assistants" message="Your account doesn't have access to assistants or personalities. Ask the owner if you need it.">
          <a auraButton routerLink="/today">Back to Today</a>
        </aura-no-permission>
      }
    }
  `,
  styles: [`
    :host { display: block; }
    .loading { display: flex; flex-direction: column; gap: var(--space-4); }
    .card { background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-md); display: flex; flex-direction: column; gap: var(--space-3); max-width: 720px; padding: var(--space-6); }
    .message { margin: 0 0 var(--space-3); }
    .actions { display: flex; flex-wrap: wrap; gap: var(--space-2); }
    .note { color: var(--text-muted); font: var(--text-meta); margin: var(--space-2) 0 0; }
  `],
})
export class AgentDetailStatesComponent {
  @Input() view: AgentDetailView = 'loading';
  @Input() signInHref = '/api/v1/auth/login';
  @Output() readonly retry = new EventEmitter<void>();
}
