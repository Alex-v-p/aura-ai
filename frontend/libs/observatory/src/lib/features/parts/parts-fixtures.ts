import type { ComponentDependencyTopology, ComponentHealth, ComponentSummary, HealthSummary } from '@aura/observatory-api-client';

/** Test fixtures for Parts of Aura (fictional parts; not used by production code). */

export function health(sampleCount: number, errorRate: number | null, latencyP95Ms: number | null = 3_100): HealthSummary {
  return { sampleCount, latencyP50Ms: 900, latencyP95Ms, errorRate, outcomes: { succeeded: sampleCount, failed: 0, cancelled: 0, unknown: 0 } };
}

export function part(componentId: string, state: ComponentSummary['definitionState'], versions: string[], h: HealthSummary, definitionVersions?: string[]): ComponentSummary {
  return { componentId, versions, firstSeenAt: '2026-11-01T00:00:00.000Z', lastSeenAt: '2026-11-26T10:00:00.000Z', health: h, definitionState: state, definitionVersions: definitionVersions ?? (state === 'declared' ? versions : undefined) };
}

export const PARTS: ReadonlyArray<ComponentSummary> = [
  part('aura.chat.replies', 'declared', ['5.0.2', '5.0.1'], health(1_904, 0.02, 4_800)),
  part('aura.integrations.calendar_sync', 'declared', ['1.4.0', '1.3.2'], health(318, 0.12)),
  part('aura.tools.web_reader', 'observed_only', ['0.9.4'], health(96, 0.14, 6_200)),
  part('aura.memory.extraction', 'declared', ['2.1.0'], health(0, null, null)),
];

export function topologyFixture(partial = false): ComponentDependencyTopology {
  const node = (dependencyId: string, componentVersion: string | null, h: HealthSummary | null, kind: 'component' | 'provider' = 'component') => ({
    dependencyId, kind, componentVersion, definitionState: 'declared' as const, deployedVersions: componentVersion ? [componentVersion] : [], availability: h ? 'observed' as const : 'unobserved' as const, health: h, partialHealth: false,
  });
  return {
    rootComponentId: 'aura.integrations.calendar_sync',
    rootComponentVersion: '1.4.0',
    nodes: [
      node('aura.integrations.google_calendar', '2.0.1', health(800, 0.01)),
      node('aura.settings.settings_store', '1.1.0', health(400, 0)),
      node('aura.secrets.secret_vault', null, null, 'provider'),
      node('aura.briefings.briefing_builder', '1.2.1', null),
    ],
    edges: [
      { sourceId: 'aura.integrations.calendar_sync', sourceVersion: '1.4.0', targetId: 'aura.integrations.google_calendar', targetVersion: '2.0.1', targetKind: 'component', resolution: 'resolved' },
      { sourceId: 'aura.integrations.calendar_sync', sourceVersion: '1.4.0', targetId: 'aura.settings.settings_store', targetVersion: '1.1.0', targetKind: 'component', resolution: 'resolved' },
      { sourceId: 'aura.integrations.calendar_sync', sourceVersion: '1.4.0', targetId: 'aura.secrets.secret_vault', targetVersion: null, targetKind: 'provider', resolution: 'version_unavailable' },
      { sourceId: 'aura.briefings.briefing_builder', sourceVersion: '1.2.1', targetId: 'aura.integrations.calendar_sync', targetVersion: '1.4.0', targetKind: 'component', resolution: 'resolved' },
    ],
    directDependencyIds: ['aura.integrations.google_calendar', 'aura.settings.settings_store', 'aura.secrets.secret_vault'],
    reverseDependencyIds: ['aura.briefings.briefing_builder'],
    partial,
    snapshotAt: '2026-11-26T10:00:00.000Z',
  };
}

export function componentHealthFixture(): ComponentHealth {
  const hours = [13, 7, 16, 41, 17];
  return {
    componentId: 'aura.integrations.calendar_sync',
    summary: health(318, 0.12),
    points: hours.map((count, index) => ({ startAt: `2026-11-26T0${index}:00:00.000Z`, endAt: `2026-11-26T0${index}:59:59.000Z`, summary: { ...health(count, 0.1), outcomes: { succeeded: count - 1, failed: 1, cancelled: 0, unknown: 0 } } })),
  };
}
