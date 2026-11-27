import { inject } from '@angular/core';
import { Router, type Routes } from '@angular/router';
import { oldTraceTarget } from '@aura/observatory';

/**
 * Observatory route map (design-summary section 5, coverage OBS-*). Four top tabs: Health,
 * Problems, Quality, More. Route params bind to component inputs (withComponentInputBinding,
 * paramsInheritanceStrategy 'always'), so child tabs also receive the parent's `runId` etc.
 * Owned by A1 (shell) after the foundation; page slices ask the coordinator for route changes.
 */
const lib = () => import('@aura/observatory');

export const OBSERVATORY_ROUTES: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'health' },
  { path: 'health', title: 'Health', loadComponent: () => lib().then((m) => m.ObsHealthPageComponent) },

  {
    path: 'problems',
    children: [
      { path: 'all', title: 'All runs', loadComponent: () => lib().then((m) => m.ObsAllRunsPageComponent) },
      {
        path: '',
        loadComponent: () => lib().then((m) => m.ObsProblemsPageComponent),
        children: [
          { path: '', pathMatch: 'full', title: 'Problems', loadComponent: () => lib().then((m) => m.ObsFailedTabComponent) },
          { path: 'slow', title: 'Slow answers', loadComponent: () => lib().then((m) => m.ObsSlowTabComponent) },
          { path: 'alerts', title: 'Alerts', loadComponent: () => lib().then((m) => m.ObsAlertsTabComponent) },
          { path: 'incidents', title: 'Incidents', loadComponent: () => lib().then((m) => m.ObsIncidentsTabComponent) },
        ],
      },
      {
        path: ':runId',
        loadComponent: () => lib().then((m) => m.ObsRunPageComponent),
        children: [
          { path: '', pathMatch: 'full', title: 'Run', loadComponent: () => lib().then((m) => m.ObsRunSummaryTabComponent) },
          { path: 'steps', title: 'Run steps', loadComponent: () => lib().then((m) => m.ObsRunStepsTabComponent) },
          { path: 'details', title: 'Run details', loadComponent: () => lib().then((m) => m.ObsRunDetailsTabComponent) },
        ],
      },
    ],
  },

  {
    path: 'quality',
    children: [
      { path: '', pathMatch: 'full', title: 'Quality', loadComponent: () => lib().then((m) => m.ObsQualityPageComponent) },
      { path: 'history', title: 'Check history', loadComponent: () => lib().then((m) => m.ObsCheckHistoryPageComponent) },
      { path: 'runs/:resultId', title: 'Check results', loadComponent: () => lib().then((m) => m.ObsCheckResultPageComponent) },
      { path: 'regressions/:regressionId', title: 'What changed', loadComponent: () => lib().then((m) => m.ObsQualityRegressionPageComponent) },
      { path: 'regressions/:regressionId/questions', title: 'Changed questions', loadComponent: () => lib().then((m) => m.ObsQualityRegressionQuestionsPageComponent) },
    ],
  },

  {
    path: 'more',
    children: [
      { path: '', pathMatch: 'full', title: 'More', loadComponent: () => lib().then((m) => m.ObsMoreHubPageComponent) },
      { path: 'charts', title: 'Activity charts', loadComponent: () => lib().then((m) => m.ObsChartsPageComponent) },
      { path: 'charts/saved', title: 'Saved views', loadComponent: () => lib().then((m) => m.ObsSavedViewsPageComponent) },
      { path: 'compare', title: 'Compare two runs', loadComponent: () => lib().then((m) => m.ObsComparePageComponent) },
      { path: 'parts', title: 'Parts of Aura', loadComponent: () => lib().then((m) => m.ObsPartsPageComponent) },
      { path: 'parts/:componentId/:componentVersion', title: 'Part of Aura', loadComponent: () => lib().then((m) => m.ObsPartDetailPageComponent) },
      { path: 'automations', title: 'Automations', loadComponent: () => lib().then((m) => m.ObsAutomationsPageComponent) },
      { path: 'storage', title: 'Storage and cleanup', loadComponent: () => lib().then((m) => m.ObsStoragePageComponent) },
      { path: 'alerts', title: 'Alerts and dashboards', loadComponent: () => lib().then((m) => m.ObsAlertsHubPageComponent) },
      { path: 'alerts/dashboards', title: 'Dashboards', loadComponent: () => lib().then((m) => m.ObsDashboardsPageComponent) },
      { path: 'alerts/dashboards/:dashboardId', title: 'Dashboard', loadComponent: () => lib().then((m) => m.ObsDashboardPageComponent) },
      { path: 'alerts/quiet', title: 'Quiet periods', loadComponent: () => lib().then((m) => m.ObsQuietPeriodsPageComponent) },
      { path: 'alerts/notes', title: 'Notes', loadComponent: () => lib().then((m) => m.ObsNotesPageComponent) },
      {
        path: 'experiments',
        children: [
          { path: '', pathMatch: 'full', title: 'Experiments and baselines', loadComponent: () => lib().then((m) => m.ObsExperimentsHubPageComponent) },
          { path: 'new', title: 'New experiment', loadComponent: () => lib().then((m) => m.ObsNewExperimentPageComponent) },
          { path: 'list', title: 'Experiments', loadComponent: () => lib().then((m) => m.ObsExperimentsListPageComponent) },
          { path: 'baselines', title: 'Baselines', loadComponent: () => lib().then((m) => m.ObsBaselinesPageComponent) },
          { path: 'baselines/new', title: 'New baseline', loadComponent: () => lib().then((m) => m.ObsNewBaselinePageComponent) },
          { path: 'compare', title: 'Compare with baseline', loadComponent: () => lib().then((m) => m.ObsBaselineComparePageComponent) },
          { path: 'regressions', title: 'Regressions', loadComponent: () => lib().then((m) => m.ObsRegressionsPageComponent) },
          { path: 'regressions/:regressionId', title: 'Regression', loadComponent: () => lib().then((m) => m.ObsRegressionDetailPageComponent) },
          { path: 'history', title: 'Experiment history', loadComponent: () => lib().then((m) => m.ObsExperimentHistoryPageComponent) },
          { path: 'datasets', title: 'Test question sets', loadComponent: () => lib().then((m) => m.ObsDatasetsPageComponent) },
          { path: 'datasets/:datasetId', title: 'Test question set', loadComponent: () => lib().then((m) => m.ObsDatasetPageComponent) },
          { path: 'suites', title: 'Check suites', loadComponent: () => lib().then((m) => m.ObsSuitesPageComponent) },
          { path: 'suites/new', title: 'New check suite', loadComponent: () => lib().then((m) => m.ObsNewSuitePageComponent) },
          { path: 'judges', title: 'Judges', loadComponent: () => lib().then((m) => m.ObsJudgesPageComponent) },
          { path: 'jobs', title: 'Check jobs', loadComponent: () => lib().then((m) => m.ObsJobsPageComponent) },
          { path: 'artifacts', title: 'Evaluation files', loadComponent: () => lib().then((m) => m.ObsEvalArtifactsPageComponent) },
          { path: 'reviews', title: 'Human reviews', loadComponent: () => lib().then((m) => m.ObsReviewsPageComponent) },
          { path: 'qualification', title: 'Judge qualification', loadComponent: () => lib().then((m) => m.ObsQualificationPageComponent) },
        ],
      },
    ],
  },

  // Old links (OBS-H-12, OBS-M-21; table on ObsStructure) open their new home by themselves.
  // Keep in step with OBS_MOVED_PAGES (features/access/old-links.ts), the "It moved" table.
  { path: 'overview', redirectTo: 'health' },
  { path: 'runs', redirectTo: 'problems/all' },
  { path: 'trace', pathMatch: 'full', redirectTo: ({ queryParams }) => inject(Router).parseUrl(oldTraceTarget(queryParams['run'])) },
  { path: 'trace/:runId', redirectTo: ({ params }) => inject(Router).parseUrl(oldTraceTarget(params['runId'])) },
  { path: 'evaluation', redirectTo: 'quality' },
  { path: 'evaluations', redirectTo: 'quality' },
  { path: 'experiments', redirectTo: 'more/experiments' },
  { path: 'components', redirectTo: 'more/parts' },
  { path: 'workflows', redirectTo: 'more/automations' },
  { path: 'analytics', redirectTo: 'more/charts' },
  { path: 'compare', redirectTo: 'more/compare' },
  { path: 'comparison', redirectTo: 'more/compare' },
  { path: 'operations', redirectTo: 'problems/alerts' },
  { path: 'retention', redirectTo: 'more/storage' },

  { path: '**', title: 'Page not found', loadComponent: () => lib().then((m) => m.ObsNotFoundPageComponent) },
];
