import { signal, type Signal } from '@angular/core';
import type { ObservatoryGatewayPort } from '../observatory-gateway';
import type { ObservatoryAuthState } from '../observatory-models';

// The run projection can lag Core ingestion well beyond a normal SSE retry.
// Keep recovery active for one minute, but at a cadence that cannot turn an
// unavailable Observatory into a request storm.
export const RUN_RECONCILIATION_DELAY_MS = 2_000;
export const SELECTED_RUN_TRAILING_REFRESH_DELAY_MS = 500;
export const MAX_RUN_RECONCILIATION_ATTEMPTS = 30;
export const LIVE_REFRESH_CADENCE_MS = 500;
export const HEALTH_HISTORY_REFRESH_CADENCE_MS = 2_000;
export const SESSION_REQUIRED_MESSAGE = 'Owner Observatory session required.';

/**
 * Owner session lifecycle shared by every Observatory sub-store. The auth
 * generation is the in-memory boundary that discards responses started under
 * an earlier session or before a destructive retention action.
 */
export class ObservatorySessionState {
  readonly authState = signal<ObservatoryAuthState>('checking');
  readonly sessionRequired = signal(false);
  /** Monotonic session boundary observed by product feature stores. */
  readonly authGenerationRevision = signal(0);
  private generationValue = 0;
  private hadAuthenticated = false;
  private pendingRecovery: ObservatoryAuthState | null = null;

  get generation(): number { return this.generationValue; }
  get hadAuthenticatedSession(): boolean { return this.hadAuthenticated; }

  /** Authenticated and not waiting for a new sign-in: live work may run. */
  isActive(): boolean { return this.authState() === 'authenticated' && !this.sessionRequired(); }

  rememberRecoveryState(state: ObservatoryAuthState): void { this.pendingRecovery = state; }

  markAuthenticated(): void {
    this.sessionRequired.set(false);
    this.authState.set('authenticated');
    this.hadAuthenticated = true;
    this.pendingRecovery = null;
  }

  advanceGeneration(): void {
    this.generationValue += 1;
    this.authGenerationRevision.update((value) => value + 1);
  }

  markSignedOut(explicitState?: ObservatoryAuthState): void {
    this.sessionRequired.set(true);
    this.authState.set(explicitState ?? this.pendingRecovery ?? (this.hadAuthenticated ? 'expired' : 'initial'));
    this.pendingRecovery = null;
  }
}

/** What a sub-store may use from the facade: transport, session and the shared sign-out boundary. */
export interface ObservatoryStoreContext {
  readonly gateway: ObservatoryGatewayPort;
  readonly session: ObservatorySessionState;
  readonly liveDisconnected: Signal<boolean>;
  signOut(message: string, explicitState?: ObservatoryAuthState): void;
}
