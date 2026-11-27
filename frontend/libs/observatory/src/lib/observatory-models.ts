/**
 * Observatory view models and fail-closed parsers. The code lives in topic files under
 * `./data-access/models/`; this barrel keeps every name importable from here.
 */
export { OBSERVATORY_STALE_AFTER_MS, healthHistoryAfterDisconnect, isOverviewStale, resourceStateFor } from './data-access/models/snapshot.models';
export type { ObservatoryHealthHistory, ObservatoryResource, ObservatoryResourceState, ObservatorySnapshot, ObservatoryViewState } from './data-access/models/snapshot.models';
export { DEFAULT_ANALYTICS_FILTERS, parseAnalyticsMetricCatalogue, parseOperationalAnalyticsSnapshot } from './data-access/models/analytics.models';
export type { AnalyticsFilters, AnalyticsResource, AnalyticsViewState } from './data-access/models/analytics.models';
export { authCopyForState, authStateForRecoveryMarker, boundedReturnPath, consumeAuthRecoveryMarker, ownerLoginHref } from './data-access/models/auth.models';
export type { ObservatoryAuthCopy, ObservatoryAuthRecoveryMarker, ObservatoryAuthState } from './data-access/models/auth.models';
export { LiveRefreshCoordinator, hasSessionRequiredRejection, isComparisonInvalidationEvent, isCurrentLoadSequence, isRunCorrelatedInvalidation, isRunProjectionInvalidation, matchesSelectedRunInvalidation } from './data-access/models/live-refresh';
export { MAX_RUN_EVIDENCE_BYTES, SELECTED_RUN_LOAD_TIMEOUT_MS, datetimeLocalToUtc, durationAriaLabel, formatDurationMs, inspectionEvidenceIsCurrent, isApprovedRunEvidenceMedia, isCurrentCapturedRunEvidenceManifest, needsRunReconciliation, needsSelectedRunReconciliation, normalizeRunFilters, selectedRunLoadError, shouldPreserveRunEvidenceDeletionState } from './data-access/models/runs.models';
export type { RunFilters, SelectedRun } from './data-access/models/runs.models';
export { ComponentDetailRequestGate, RequestGenerationGate } from './data-access/models/request-gates';
export type { ComponentDetailRequestToken, RequestToken } from './data-access/models/request-gates';
export { componentAvailabilityLabel, componentCatalogueViewFor, dependencyNodeForEdge, parseComponentDefinition, parseComponentDependencyTopology } from './data-access/models/components.models';
export type { ComponentCatalogueSelection, ComponentCatalogueView, DependencyNodeIdentity } from './data-access/models/components.models';
export { parseRunComparison } from './data-access/models/comparison.models';
export type { ObservatoryComparison, ObservatoryComparisonState } from './data-access/models/comparison.models';
export type { RetentionRequest, RetentionState } from './data-access/models/retention.models';
export type { ComponentCollection, ComponentDefinition, ComponentDependencyTopology, ComponentHealth, DeploymentCollection, HealthHistoryPage, LiveEvent, Overview, RetentionAction, RunDetail, RunInspection, RunPage, SelfMonitoringSnapshot, TraceDetail } from '@aura/observatory-api-client';
