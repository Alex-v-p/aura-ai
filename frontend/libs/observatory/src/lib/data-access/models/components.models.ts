/** Component catalogue: selection, fail-closed definition and topology parsers, labels. */
import type { ComponentDefinition, ComponentDependencyTopology, ComponentHealth } from '@aura/observatory-api-client';
import { MAX_DEFINITION_ITEMS, MAX_TOPOLOGY_EDGES, MAX_TOPOLOGY_NODES, boundedNullableText, boundedTextList, record, safeText } from './model-guards';
import { type ObservatoryResourceState } from './snapshot.models';

export type ComponentCatalogueSelection = {
  readonly componentId: string;
  readonly componentVersion: string;
  readonly definition: ComponentDefinition | null;
  readonly topology: ComponentDependencyTopology | null;
  readonly state: 'idle' | 'loading' | 'ready' | 'partial' | 'error';
  readonly error: string | null;
};

function validHealth(value: unknown): value is ComponentHealth {
  const item = record(value); const outcomes = record(item?.['outcomes']);
  return Boolean(item && outcomes && Number.isSafeInteger(item['sampleCount']) && (item['sampleCount'] as number) >= 0 && (item['latencyP50Ms'] === null || (typeof item['latencyP50Ms'] === 'number' && Number.isFinite(item['latencyP50Ms']) && item['latencyP50Ms'] >= 0)) && (item['latencyP95Ms'] === null || (typeof item['latencyP95Ms'] === 'number' && Number.isFinite(item['latencyP95Ms']) && item['latencyP95Ms'] >= 0)) && (item['errorRate'] === null || (typeof item['errorRate'] === 'number' && Number.isFinite(item['errorRate']) && item['errorRate'] >= 0 && item['errorRate'] <= 1)) && ['succeeded', 'failed', 'cancelled', 'unknown'].every((key) => Number.isSafeInteger(outcomes[key]) && (outcomes[key] as number) >= 0));
}
/** Validate closed generated responses before metadata reaches the template. */
export function parseComponentDefinition(value: unknown): ComponentDefinition | null {
  const item = record(value); const dependencies = item?.['dependencies'];
  if (!item || !safeText(item['componentId']) || !safeText(item['componentVersion']) || !safeText(item['owner']) || !safeText(item['category']) || !safeText(item['inputSchemaId']) || !safeText(item['outputSchemaId']) || !boundedTextList(item['measurements']) || !boundedTextList(item['evaluators']) || !Array.isArray(dependencies) || dependencies.length > MAX_DEFINITION_ITEMS) return null;
  if (!dependencies.every((dependency) => { const edge = record(dependency); return Boolean(edge && safeText(edge['dependencyId']) && (edge['kind'] === 'component' || edge['kind'] === 'provider') && boundedNullableText(edge['requiredVersion'])); })) return null;
  return item as unknown as ComponentDefinition;
}
export function parseComponentDependencyTopology(value: unknown): ComponentDependencyTopology | null {
  const item = record(value); const nodes = item?.['nodes']; const edges = item?.['edges'];
  if (!item || !safeText(item['rootComponentId']) || !safeText(item['rootComponentVersion']) || !Array.isArray(nodes) || nodes.length > MAX_TOPOLOGY_NODES || !Array.isArray(edges) || edges.length > MAX_TOPOLOGY_EDGES || !boundedTextList(item['directDependencyIds']) || !boundedTextList(item['reverseDependencyIds']) || typeof item['partial'] !== 'boolean' || !safeText(item['snapshotAt'])) return null;
  if (!nodes.every((node) => { const entry = record(node); return Boolean(entry && safeText(entry['dependencyId']) && (entry['kind'] === 'component' || entry['kind'] === 'provider') && boundedNullableText(entry['componentVersion']) && (entry['definitionState'] === 'declared' || entry['definitionState'] === 'observed_only' || entry['definitionState'] === 'missing') && boundedTextList(entry['deployedVersions']) && (entry['availability'] === 'observed' || entry['availability'] === 'unobserved' || entry['availability'] === 'unavailable') && (entry['health'] === null || validHealth(entry['health'])) && typeof entry['partialHealth'] === 'boolean'); })) return null;
  if (!edges.every((edge) => { const entry = record(edge); return Boolean(entry && safeText(entry['sourceId']) && safeText(entry['sourceVersion']) && safeText(entry['targetId']) && boundedNullableText(entry['targetVersion']) && (entry['targetKind'] === 'component' || entry['targetKind'] === 'provider') && (entry['resolution'] === 'resolved' || entry['resolution'] === 'missing_definition' || entry['resolution'] === 'version_unavailable')); })) return null;
  return item as unknown as ComponentDependencyTopology;
}
export function componentAvailabilityLabel(availability: string): string {
  switch (availability) {
    case 'observed': return 'Observed';
    case 'unobserved': return 'Unobserved';
    case 'unavailable': return 'Unavailable';
    default: return 'Unavailable';
  }
}
export type DependencyNodeIdentity = { readonly dependencyId: string; readonly componentVersion: string | null };
export function dependencyNodeForEdge<T extends DependencyNodeIdentity>(nodes: ReadonlyArray<T>, dependencyId: string, componentVersion: string | null): T | undefined {
  return nodes.find((node) => node.dependencyId === dependencyId && node.componentVersion === componentVersion);
}

export type ComponentCatalogueView = 'loading' | 'error' | 'empty' | 'data';
/** A stale catalogue keeps its last successful cards visible; without cards it falls back to empty recovery copy. */
export function componentCatalogueViewFor(state: ObservatoryResourceState, itemCount: number): ComponentCatalogueView {
  if (state === 'loading') return 'loading';
  if (state === 'error') return 'error';
  if (state === 'stale' && itemCount > 0) return 'data';
  if (state === 'ready' && itemCount > 0) return 'data';
  return 'empty';
}
