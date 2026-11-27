/**
 * Test-only Angular helpers for the Quality render specs: a fake Observatory gateway answering by
 * operation id, a signed-in session stub and the providers. Import with a relative path only.
 */
import { signal, type Provider } from '@angular/core';
import { provideRouter } from '@angular/router';
import { OBSERVATORY_GATEWAY, type ObservatoryGatewayPort } from '../../observatory-gateway';
import { ObservatoryStore } from '../../observatory-store';
import { page } from './quality-fixtures';

export * from './quality-fixtures';

type Handler = (input: { path: Record<string, unknown>; query: Record<string, unknown>; body?: unknown }) => unknown;

/** Fake gateway: `handlers[operationId]` answers (throw to fail); every other list operation returns an empty page. */
export function fakeGateway(handlers: Record<string, Handler> = {}) {
  const calls: Array<{ operation: string; input: unknown }> = [];
  const gateway: ObservatoryGatewayPort = {
    async execute(operation, input) {
      calls.push({ operation, input });
      const handler = handlers[operation];
      if (handler) return handler(input as never) as never;
      if (operation.startsWith('list')) return page([]) as never;
      throw new Error(`Observatory request failed (404)`);
    },
    ensureSession: async () => undefined,
    logout: async () => 'confirmed',
    connectLive: () => undefined,
    reconnectLive: () => undefined,
    disconnectLive: () => undefined,
    connectEvaluationLive: () => undefined,
    reconnectEvaluationLive: () => undefined,
    disconnectEvaluationLive: () => undefined,
    connectOperationsLive: () => undefined,
    reconnectOperationsLive: () => undefined,
    disconnectOperationsLive: () => undefined,
  };
  return { gateway, calls };
}

/** Signed-in session stub for connectEvaluationWorkspace() and the banner. */
export function sessionStub() {
  return {
    authState: signal('authenticated'),
    evaluationRevision: signal(0),
    evaluationChange: signal(null),
    evaluationLiveDisconnected: signal(false),
    reconnectEvaluationLive: () => undefined,
    requireSession: () => undefined,
  };
}

export function qualityProviders(gateway: ObservatoryGatewayPort, extra: Provider[] = []): Provider[] {
  return [
    provideRouter([]),
    { provide: OBSERVATORY_GATEWAY, useValue: gateway },
    { provide: ObservatoryStore, useValue: sessionStub() },
    ...extra,
  ];
}

/** Lets promises and change detection settle a few rounds. */
export async function settle(fixture: { detectChanges(): void; whenStable(): Promise<unknown> }, rounds = 3): Promise<void> {
  for (let index = 0; index < rounds; index += 1) {
    fixture.detectChanges();
    await fixture.whenStable();
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  fixture.detectChanges();
}
