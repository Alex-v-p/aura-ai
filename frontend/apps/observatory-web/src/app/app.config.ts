import type { ApplicationConfig } from '@angular/core';
import { TitleStrategy, provideRouter, withComponentInputBinding, withRouterConfig } from '@angular/router';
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
      // No withInMemoryScrolling: AppComponent scrolls to the top only when the path changes,
      // so filter and period changes (query only) keep the scroll position.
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
