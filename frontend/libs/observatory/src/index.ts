export * from './lib/observatory-models';
export * from './lib/observatory-gateway';
export * from './lib/observatory-session';
export * from './lib/observatory-store';
export * from './lib/features/evaluation/evaluation-workspace.store';
export * from './lib/features/experiments/experiment-workspace.store';
export * from './lib/features/experiments/experiment-contract-guards';
export * from './lib/features/evaluation/evaluation-dto-adapter';
export * from './lib/features/operations/operations-workspace.store';
export * from './lib/features/workflows/workflow-monitoring.store';
export * from './lib/presentation/observatory-presentation';
export * from './lib/presentation/observatory-icon.component';

// Redesign (UI7) barrels. Each folder's index.ts is owned by that folder's slice; old exports
// above are removed by the slice that deletes the old file.
export * from './lib/ui';
export * from './lib/features/health';
export * from './lib/features/problems';
export * from './lib/features/live-alerts';
export * from './lib/features/run';
export * from './lib/features/quality';
export * from './lib/features/more';
export * from './lib/features/charts';
export * from './lib/features/storage';
export * from './lib/features/compare';
export * from './lib/features/parts';
export * from './lib/features/automations';
export * from './lib/features/alerts-dashboards';
export * from './lib/features/experiments';
export * from './lib/features/eval-setup';
export * from './lib/features/access';
export * from './lib/features/replay';
