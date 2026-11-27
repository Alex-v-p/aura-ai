import { ChangeDetectionStrategy, Component, Input, inject } from '@angular/core';
import { ButtonComponent, StatePanelComponent } from '@aura/shared/ui';
import { ResearchActions } from './research-actions';

/**
 * Signed out (RES-17, app-wide sign-in pattern): shown in place of the research content.
 * "Sign in again" goes to the Aura sign-in and comes back to this page.
 */
@Component({
  selector: 'aura-research-signed-out',
  standalone: true,
  imports: [StatePanelComponent, ButtonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-state-panel icon="lock" tone="neutral" border="solid" [layout]="context === 'drawer' ? 'inline' : 'centered'"
      [headingLevel]="context === 'drawer' ? 3 : 2" mode="status" title="Your session ended"
      message="Sign in again to see your research. Nothing was changed, and running research keeps going.">
      <div class="actions" [class.in-drawer]="context === 'drawer'">
        <button auraButton type="button" variant="primary" (click)="actions.signIn()">Sign in again</button>
        <p class="note">You'll come back to this page after signing in.</p>
      </div>
    </aura-state-panel>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .actions { align-items: center; display: flex; flex-direction: column; gap: var(--space-2); }
    .actions.in-drawer { align-items: flex-start; }
    .note { color: var(--text-muted); font: var(--text-meta); margin: 0; }
  `],
})
export class ResearchAccessSignedOutComponent {
  protected readonly actions = inject(ResearchActions);
  @Input() context: 'page' | 'drawer' = 'page';
}

/** "We can't find this research" (RES-17): /research/:id unknown, deleted, or not yours. */
@Component({
  selector: 'aura-research-not-found',
  standalone: true,
  imports: [StatePanelComponent, ButtonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-state-panel icon="search" tone="neutral" border="solid" layout="centered" [headingLevel]="3"
      title="We can't find this research" message="It may have been deleted, or the link is wrong.">
      <button auraButton type="button" variant="secondary" (click)="actions.close()">Back to Research</button>
    </aura-state-panel>
  `,
  styles: [`:host { display: block; min-width: 0; }`],
})
export class ResearchNotFoundComponent {
  protected readonly actions = inject(ResearchActions);
}

/** "You don't have access to this research" (RES-07 no permission): names the access, no retry. */
@Component({
  selector: 'aura-research-no-access',
  standalone: true,
  imports: [StatePanelComponent, ButtonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-state-panel icon="lock" tone="neutral" border="solid" layout="centered" [headingLevel]="3"
      title="You don't have access to this research" message="Ask the owner if you need it.">
      <button auraButton type="button" variant="secondary" (click)="actions.close()">Back to Research</button>
    </aura-state-panel>
  `,
  styles: [`:host { display: block; min-width: 0; }`],
})
export class ResearchNoAccessComponent {
  protected readonly actions = inject(ResearchActions);
}
