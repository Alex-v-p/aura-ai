import type { CanDeactivateFn } from '@angular/router';

/** Implemented by PersonaCreatePageComponent: asks "Discard this new personality?" when leaving with changes. */
export interface PersonaCreateLeaveCheck {
  canLeave(): boolean | Promise<boolean>;
}

/**
 * Route guard for `/personas/new` so leaving through the sidebar or a back link also asks before
 * discarding (PERS-04). Wire it in app.routes:
 * `{ path: 'personas/new', component: PersonaCreatePageComponent, canDeactivate: [personaCreateCanDeactivate] }`.
 */
export const personaCreateCanDeactivate: CanDeactivateFn<PersonaCreateLeaveCheck> = (component) =>
  component?.canLeave ? component.canLeave() : true;
