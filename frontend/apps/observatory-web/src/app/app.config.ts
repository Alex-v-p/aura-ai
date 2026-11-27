import type { ApplicationConfig } from '@angular/core';
import { TitleStrategy, provideRouter, withComponentInputBinding, withInMemoryScrolling, withRouterConfig } from '@angular/router';
import { EvaluationWorkspaceStore, FetchObservatoryTransport, OBSERVATORY_GATEWAY, ObservatoryStore } from '@aura/observatory';
import { OBSERVATORY_ROUTES } from './app.routes';
import { ObsTitleStrategy } from './title-strategy';

/** Global providers for the Observatory app: router, the BFF transport and the shared stores. */
export const appConfig: ApplicationConfig = {
  providers: [
    provideRouter(
      OBSERVATORY_ROUTES,
      withComponentInputBinding(),
      withRouterConfig({ paramsInheritanceStrategy: 'always' }),
      withInMemoryScrolling({ scrollPositionRestoration: 'top' }),
    ),
    { provide: TitleStrategy, useExisting: ObsTitleStrategy },
    FetchObservatoryTransport,
    { provide: OBSERVATORY_GATEWAY, useExisting: FetchObservatoryTransport },
    // One app-wide instance each. OperationsWorkspaceStore is providedIn: 'root' (shared by
    // Problems › Alerts, More › Alerts and dashboards and the charts); the Experiments and
    // Automations pages provide their own ExperimentWorkspaceStore / WorkflowMonitoringStore.
    ObservatoryStore,
    EvaluationWorkspaceStore,
  ],
};
