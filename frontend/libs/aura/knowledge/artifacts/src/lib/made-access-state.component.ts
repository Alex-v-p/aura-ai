import { ChangeDetectionStrategy, Component, Input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ButtonComponent, StatePanelComponent } from '@aura/shared/ui';

export type MadeAccessKind = 'signed-out' | 'not-found' | 'no-access';

/** Sign-in URL that brings the person back to `returnTo` (same pattern as Briefings). */
export function signInUrl(returnTo: string): string {
  return `/api/v1/auth/login?return_to=${encodeURIComponent(returnTo)}`;
}

/**
 * MADE-09. `signed-out` replaces the list (session ended, 401); `not-found` sits in the drawer
 * when /artifacts/:id is unknown or deleted; `no-access` (MADE-01 no permission) when the item
 * answers 403.
 */
@Component({
  selector: 'aura-made-access-state',
  standalone: true,
  imports: [RouterLink, ButtonComponent, StatePanelComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (kind === 'signed-out') {
      <aura-state-panel class="gate" layout="centered" border="solid" icon="lock" mode="status" [headingLevel]="2"
        title="Your session ended" message="Sign in again to see what Aura made for you. Nothing was changed.">
        <div class="signin">
          <button auraButton type="button" variant="primary" (click)="signIn()">Sign in again</button>
          <p class="hint">You'll come back to this page after signing in.</p>
        </div>
      </aura-state-panel>
    } @else if (kind === 'no-access') {
      <aura-state-panel layout="centered" border="solid" icon="lock" [headingLevel]="3"
        title="You don't have access to this item" message="It may belong to someone else, or the link is wrong.">
        <a auraButton variant="secondary" routerLink="/artifacts">Back to Made by Aura</a>
      </aura-state-panel>
    } @else {
      <aura-state-panel layout="centered" border="solid" icon="search" [headingLevel]="3"
        title="We can't find this item" message="It may have been deleted, or the link is wrong.">
        <a auraButton variant="secondary" routerLink="/artifacts">Back to Made by Aura</a>
      </aura-state-panel>
    }
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .gate { margin-top: 8px; }
    .signin { align-items: center; display: flex; flex-direction: column; gap: 10px; }
    .hint { color: var(--text-muted); font: var(--text-meta); margin: 0; }
  `],
})
export class MadeAccessStateComponent {
  @Input({ required: true }) kind!: MadeAccessKind;

  signIn(): void {
    if (typeof window === 'undefined') return;
    this.redirect(signInUrl(`${window.location.pathname}${window.location.search}`));
  }

  /** Full-page navigation to Aura sign-in; separate so tests can stub it. */
  redirect(url: string): void { window.location.assign(url); }
}
