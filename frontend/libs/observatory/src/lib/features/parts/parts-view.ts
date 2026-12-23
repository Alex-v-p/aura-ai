import type {
  ComponentDependencyTopology,
  ComponentSummary,
  DependencyEdge,
  DependencyNode,
  HealthPoint,
  HealthSummary,
} from '@aura/observatory-api-client';
import { dependencyNodeForEdge, formatDurationMs } from '../../observatory-models';
import { formatClockTime, formatCount, formatPercent } from '../../ui/obs-format';
import { partName } from './part-names';

/** Plain wording and view models for Parts of Aura (OBS-M-02..05). */

export type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';
export type PartFilter = 'all' | 'declared' | 'observed_only' | 'missing';

/** A part "has trouble" when more than 1 in 10 uses failed (the old catalogue's rule). */
export const TROUBLE_ERROR_RATE = 0.1;
export const PARTS_PAGE_SIZE = 10;

export const PART_FILTERS: ReadonlyArray<{ readonly value: PartFilter; readonly label: string }> = [
  { value: 'all', label: 'All parts' },
  { value: 'declared', label: 'Has a description' },
  { value: 'observed_only', label: 'Seen in use only' },
  { value: 'missing', label: 'Description missing' },
];

export function filterLabel(filter: PartFilter): string {
  return PART_FILTERS.find((item) => item.value === filter)?.label ?? 'All parts';
}

export type HealthWord = { readonly word: string; readonly tone: Tone };

export function healthWord(health: Pick<HealthSummary, 'errorRate'> | null | undefined): HealthWord {
  const rate = health?.errorRate ?? null;
  if (rate === null) return { word: 'No recent activity', tone: 'neutral' };
  if (rate > TROUBLE_ERROR_RATE) return { word: 'Having trouble', tone: 'danger' };
  return { word: 'Working well', tone: 'success' };
}

export function definitionWord(state: ComponentSummary['definitionState']): string {
  if (state === 'declared') return 'Has a description';
  if (state === 'missing') return 'Description missing';
  return 'Seen in use only';
}

export function hasDescription(part: Pick<ComponentSummary, 'definitionState'>): boolean {
  return part.definitionState === 'declared';
}

/** "318 uses · 12% failed · slow end 3.1 s" or "No uses recorded recently". */
export function usageLine(health: HealthSummary | null | undefined): string {
  if (!health || health.sampleCount === 0) return 'No uses recorded recently';
  const parts = [`${formatCount(health.sampleCount)} ${health.sampleCount === 1 ? 'use' : 'uses'}`];
  if (health.errorRate !== null) parts.push(`${formatPercent(health.errorRate)} failed`);
  if (health.latencyP95Ms !== null) parts.push(`slow end ${formatDurationMs(health.latencyP95Ms)}`);
  return parts.join(' · ');
}

/** The version a part opens on: first declared version, else the first version seen. */
export function defaultVersion(part: Pick<ComponentSummary, 'versions' | 'definitionVersions'>): string | null {
  return part.definitionVersions?.[0] ?? part.versions[0] ?? null;
}

/** Versions for the picker, running version first, no duplicates. */
export function versionChoices(part: Pick<ComponentSummary, 'versions' | 'definitionVersions'>): ReadonlyArray<string> {
  return [...new Set([...(part.definitionVersions ?? []), ...part.versions])];
}

export type PartKpi = { readonly key: string; readonly label: string; readonly count: number; readonly tone: 'neutral' | 'success' | 'warning' | 'danger' };

export function partKpis(parts: ReadonlyArray<ComponentSummary>, stale: boolean): ReadonlyArray<PartKpi> {
  const count = (test: (part: ComponentSummary) => boolean) => parts.filter(test).length;
  return [
    { key: 'total', label: 'All parts', count: parts.length, tone: 'neutral' },
    { key: 'healthy', label: 'Working well', count: count((p) => healthWord(p.health).word === 'Working well'), tone: 'success' },
    { key: 'degraded', label: 'Having trouble', count: count((p) => healthWord(p.health).word === 'Having trouble'), tone: 'danger' },
    { key: 'no-data', label: 'No recent activity', count: count((p) => p.health.errorRate === null), tone: 'neutral' },
    { key: 'missing-definition', label: 'No description', count: count((p) => !hasDescription(p)), tone: 'warning' },
    { key: 'stale', label: 'Out of date', count: stale ? parts.length : 0, tone: stale ? 'warning' : 'neutral' },
  ];
}

/** Trouble first: no description, then having trouble, then no recent activity; stable otherwise. */
export function problemScore(part: ComponentSummary): number {
  if (!hasDescription(part)) return 5;
  if (part.health.errorRate !== null && part.health.errorRate > TROUBLE_ERROR_RATE) return 4;
  if (part.health.errorRate === null) return 3;
  return 1;
}

export function filterParts(parts: ReadonlyArray<ComponentSummary>, search: string, filter: PartFilter): ReadonlyArray<ComponentSummary> {
  const term = search.trim().toLowerCase();
  return parts
    .map((part, index) => ({ part, index }))
    .filter(({ part }) => {
      const matchesSearch = !term || [part.componentId, partName(part.componentId), ...part.versions, ...(part.definitionVersions ?? [])].some((value) => value.toLowerCase().includes(term));
      const matchesFilter = filter === 'all' || (filter === 'missing' ? !hasDescription(part) : (part.definitionState ?? 'observed_only') === filter);
      return matchesSearch && matchesFilter;
    })
    .sort((a, b) => problemScore(b.part) - problemScore(a.part) || a.index - b.index)
    .map(({ part }) => part);
}

/** Link to a part's detail page. */
export function partLink(componentId: string, version: string): ReadonlyArray<string> {
  return ['/more/parts', componentId, version];
}

// ---------- Detail: recent outcomes ----------

export type TrendBar = { readonly key: string; readonly label: string; readonly count: number; readonly percent: number; readonly failed: number };

export function trendBars(points: ReadonlyArray<HealthPoint>, limit = 12): ReadonlyArray<TrendBar> {
  const recent = points.slice(-limit);
  const max = Math.max(1, ...recent.map((point) => point.summary.sampleCount));
  return recent.map((point) => ({
    key: point.startAt,
    label: formatClockTime(point.startAt),
    count: point.summary.sampleCount,
    failed: point.summary.outcomes.failed,
    percent: point.summary.sampleCount ? Math.max(4, Math.round((point.summary.sampleCount / max) * 100)) : 0,
  }));
}

export function trendSentence(bars: ReadonlyArray<TrendBar>): string {
  if (!bars.length) return 'No uses recorded in this period.';
  return bars.map((bar) => `${bar.label} · ${formatCount(bar.count)} ${bar.count === 1 ? 'use' : 'uses'}`).join(' · ');
}

// ---------- Detail: how parts connect ----------

export type ConnectionCard = {
  readonly id: string;
  readonly name: string;
  readonly versionText: string;
  readonly health: HealthWord;
  readonly link: ReadonlyArray<string> | null;
};

function nodeFor(topology: ComponentDependencyTopology, id: string, version: string | null): DependencyNode | undefined {
  return dependencyNodeForEdge(topology.nodes, id, version) ?? topology.nodes.find((node) => node.dependencyId === id);
}

function card(topology: ComponentDependencyTopology, id: string, version: string | null): ConnectionCard {
  const node = nodeFor(topology, id, version);
  const resolvedVersion = version ?? node?.componentVersion ?? null;
  const linkVersion = resolvedVersion ?? node?.deployedVersions[0] ?? null;
  const isPart = (node?.kind ?? 'component') === 'component';
  return {
    id,
    name: partName(id),
    versionText: resolvedVersion ? `version ${resolvedVersion}` : 'any version',
    health: nodeHealth(node),
    link: isPart && linkVersion ? partLink(id, linkVersion) : null,
  };
}

export function nodeHealth(node: DependencyNode | undefined): HealthWord {
  if (!node || !node.health) return { word: 'No data', tone: 'neutral' };
  return healthWord(node.health);
}

/** "Uses" cards: what this part depends on. */
export function usesCards(topology: ComponentDependencyTopology): ReadonlyArray<ConnectionCard> {
  const root = topology.rootComponentId;
  const direct = topology.edges.filter((edge) => edge.sourceId === root && edge.sourceVersion === topology.rootComponentVersion);
  if (direct.length) return direct.map((edge) => card(topology, edge.targetId, edge.targetVersion));
  return topology.directDependencyIds.map((id) => card(topology, id, null));
}

/** "Used by" cards: parts that depend on this one. */
export function usedByCards(topology: ComponentDependencyTopology): ReadonlyArray<ConnectionCard> {
  const root = topology.rootComponentId;
  const reverse = topology.edges.filter((edge) => edge.targetId === root);
  const seen = new Set<string>();
  const cards: ConnectionCard[] = [];
  for (const edge of reverse) {
    const key = `${edge.sourceId}@${edge.sourceVersion}`;
    if (seen.has(key)) continue;
    seen.add(key);
    cards.push(card(topology, edge.sourceId, edge.sourceVersion));
  }
  for (const id of topology.reverseDependencyIds) {
    if (cards.some((item) => item.id === id)) continue;
    cards.push(card(topology, id, null));
  }
  return cards;
}

export type ConnectionRow = {
  readonly key: string;
  readonly from: string;
  readonly fromId: string;
  readonly to: string;
  readonly toId: string;
  readonly kind: string;
  readonly link: string;
  readonly status: string;
};

export function resolutionWord(resolution: DependencyEdge['resolution']): string {
  if (resolution === 'resolved') return 'Found';
  if (resolution === 'missing_definition') return 'No description';
  return 'Version not found';
}

export function kindWord(kind: DependencyEdge['targetKind']): string {
  return kind === 'provider' ? 'Service' : 'Part';
}

export function nodeStatus(node: DependencyNode | undefined): string {
  if (!node) return 'No data';
  if (!node.health) return node.availability === 'unobserved' ? 'Not seen in use' : 'No data';
  const health = healthWord(node.health);
  const failed = node.health.errorRate === null ? '' : ` · ${formatPercent(node.health.errorRate)} failed`;
  return `${health.word}${failed}${node.partialHealth ? ' · partly recorded' : ''}`;
}

export function connectionRows(topology: ComponentDependencyTopology): ReadonlyArray<ConnectionRow> {
  return topology.edges.map((edge, index) => ({
    key: `${edge.sourceId}:${edge.sourceVersion}:${edge.targetId}:${edge.targetVersion ?? '*'}:${index}`,
    from: `${partName(edge.sourceId)} ${edge.sourceVersion}`,
    fromId: edge.sourceId,
    to: edge.targetVersion ? `${partName(edge.targetId)} ${edge.targetVersion}` : `${partName(edge.targetId)}, any version`,
    toId: edge.targetId,
    kind: kindWord(edge.targetKind),
    link: resolutionWord(edge.resolution),
    status: nodeStatus(dependencyNodeForEdge(topology.nodes, edge.targetId, edge.targetVersion)),
  }));
}
