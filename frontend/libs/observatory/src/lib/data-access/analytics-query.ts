import type { AnalyticsMetricCatalogue } from '@aura/observatory-api-client';
import type { AnalyticsFilters } from '../observatory-models';

/**
 * Align the requested metric's unit with the catalogue. Returns the same
 * object when nothing changes, so callers can detect a correction by identity.
 */
export function alignAnalyticsFilters(items: AnalyticsMetricCatalogue['items'], requested: AnalyticsFilters): AnalyticsFilters {
  const definition = items.find((item) => item.metric === requested.metric && (requested.focus === 'all' || item.focusAreas.includes(requested.focus)));
  return definition && (definition.metric !== requested.metric || definition.unit !== requested.unit)
    ? { ...requested, metric: definition.metric, unit: definition.unit }
    : requested;
}

/** The bounded, metadata-only query for queryOperationalAnalytics; empty optional filters are omitted. */
export function analyticsQueryFor(filters: AnalyticsFilters) {
  return {
    metric: filters.metric,
    unit: filters.unit,
    aggregation: filters.aggregation,
    focus: filters.focus,
    bucket: filters.bucket,
    group_by: filters.groupBy,
    ...(filters.from ? { from: filters.from } : {}),
    ...(filters.to ? { to: filters.to } : {}),
    ...(filters.component ? { component: filters.component } : {}),
    ...(filters.deployment ? { deployment: filters.deployment } : {}),
  };
}
