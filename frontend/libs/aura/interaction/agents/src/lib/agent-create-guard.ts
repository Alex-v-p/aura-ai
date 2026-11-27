import type { CanDeactivateFn } from '@angular/router';

/** Implemented by AgentCreatePageComponent: asks "Discard this new assistant?" when leaving with changes. */
export interface AgentCreateLeaveCheck {
  canLeave(nextUrl?: string): boolean | Promise<boolean>;
}

/**
 * Route guard for `/agents/new` so leaving through the sidebar or the "All assistants" link also asks
 * before discarding. Wire it in app.routes: `{ path: 'agents/new', component: AgentCreatePageComponent,
 * canDeactivate: [agentCreateCanDeactivate] }`. Going to New personality is allowed (the draft survives).
 */
export const agentCreateCanDeactivate: CanDeactivateFn<AgentCreateLeaveCheck> = (component, _route, _state, nextState) =>
  component?.canLeave ? component.canLeave(nextState?.url) : true;
