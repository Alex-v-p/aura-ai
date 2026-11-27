import { inject } from '@angular/core';
import { Router, type Routes } from '@angular/router';
import {
  ObsAlertsHubPageComponent, ObsAlertsTabComponent, ObsAllRunsPageComponent, ObsAutomationsPageComponent,
  ObsBaselineComparePageComponent, ObsBaselinesPageComponent, ObsChartsPageComponent, ObsCheckHistoryPageComponent,
  ObsCheckResultPageComponent, ObsComparePageComponent, ObsDashboardPageComponent, ObsDashboardsPageComponent,
  ObsDatasetPageComponent, ObsDatasetsPageComponent, ObsEvalArtifactsPageComponent, ObsExperimentHistoryPageComponent,
  ObsExperimentsHubPageComponent, ObsExperimentsListPageComponent, ObsFailedTabComponent, ObsHealthPageComponent,
  ObsIncidentsTabComponent, ObsJobsPageComponent, ObsJudgesPageComponent, ObsMoreHubPageComponent,
  ObsNewBaselinePageComponent, ObsNewExperimentPageComponent, ObsNewSuitePageComponent, ObsNotFoundPageComponent,
  ObsNotesPageComponent, ObsPartDetailPageComponent, ObsPartsPageComponent, ObsProblemsPageComponent,
  ObsQualificationPageComponent, ObsQualityPageComponent, ObsQualityRegressionPageComponent,
  ObsQualityRegressionQuestionsPageComponent, ObsQuietPeriodsPageComponent, ObsRegressionDetailPageComponent,
  ObsRegressionsPageComponent, ObsReplayListPageComponent, ObsReplayPageComponent, ObsReviewsPageComponent, ObsRunDetailsTabComponent, ObsRunPageComponent,
  ObsRunStepsTabComponent, ObsRunSummaryTabComponent, ObsSavedViewsPageComponent, ObsSlowTabComponent,
  ObsStoragePageComponent, ObsSuitesPageComponent, oldTraceTarget,
} from '@aura/observatory';

/**
 * Observatory route map (design-summary section 5, coverage OBS-*). Four top tabs: Health,
 * Problems, Quality, More. Route params bind to component inputs (withComponentInputBinding,
 * paramsInheritanceStrategy 'always'), so child tabs also receive the parent's `runId` etc.
 * Pages are referenced statically: the shell already imports `@aura/observatory`, so lazy
 * chunks would not split anything (and Nx forbids mixing static and lazy imports of one lib).
 */

export const OBSERVATORY_ROUTES: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'health' },
  { path: 'health', title: 'Health', component: ObsHealthPageComponent },

  {
    path: 'problems',
    children: [
      { path: 'all', title: 'All runs', component: ObsAllRunsPageComponent },
      {
        path: '',
        component: ObsProblemsPageComponent,
        children: [
          { path: '', pathMatch: 'full', title: 'Problems', component: ObsFailedTabComponent },
          { path: 'slow', title: 'Slow answers', component: ObsSlowTabComponent },
          { path: 'alerts', title: 'Alerts', component: ObsAlertsTabComponent },
          { path: 'incidents', title: 'Incidents', component: ObsIncidentsTabComponent },
        ],
      },
      {
        path: ':runId',
        component: ObsRunPageComponent,
        children: [
          { path: '', pathMatch: 'full', title: 'Run', component: ObsRunSummaryTabComponent },
          { path: 'steps', title: 'Run steps', component: ObsRunStepsTabComponent },
          { path: 'details', title: 'Run details', component: ObsRunDetailsTabComponent },
        ],
      },
    ],
  },

  {
    path: 'quality',
    children: [
      { path: '', pathMatch: 'full', title: 'Quality', component: ObsQualityPageComponent },
      { path: 'history', title: 'Check history', component: ObsCheckHistoryPageComponent },
      { path: 'runs/:resultId', title: 'Check results', component: ObsCheckResultPageComponent },
      { path: 'regressions/:regressionId', title: 'What changed', component: ObsQualityRegressionPageComponent },
      { path: 'regressions/:regressionId/questions', title: 'Changed questions', component: ObsQualityRegressionQuestionsPageComponent },
    ],
  },

  {
    path: 'more',
    children: [
      { path: '', pathMatch: 'full', title: 'More', component: ObsMoreHubPageComponent },
      { path: 'charts', title: 'Activity charts', component: ObsChartsPageComponent },
      { path: 'charts/saved', title: 'Saved views', component: ObsSavedViewsPageComponent },
      { path: 'compare', title: 'Compare two runs', component: ObsComparePageComponent },
      { path: 'replay', title: 'Replay a chat', component: ObsReplayListPageComponent },
      { path: 'replay/:conversationId', title: 'Chat replay', component: ObsReplayPageComponent },
      { path: 'parts', title: 'Parts of Aura', component: ObsPartsPageComponent },
      { path: 'parts/:componentId/:componentVersion', title: 'Part of Aura', component: ObsPartDetailPageComponent },
      { path: 'automations', title: 'Automations', component: ObsAutomationsPageComponent },
      { path: 'storage', title: 'Storage and cleanup', component: ObsStoragePageComponent },
      { path: 'alerts', title: 'Alerts and dashboards', component: ObsAlertsHubPageComponent },
      { path: 'alerts/dashboards', title: 'Dashboards', component: ObsDashboardsPageComponent },
      { path: 'alerts/dashboards/:dashboardId', title: 'Dashboard', component: ObsDashboardPageComponent },
      { path: 'alerts/quiet', title: 'Quiet periods', component: ObsQuietPeriodsPageComponent },
      { path: 'alerts/notes', title: 'Notes', component: ObsNotesPageComponent },
      {
        path: 'experiments',
        children: [
          { path: '', pathMatch: 'full', title: 'Experiments and baselines', component: ObsExperimentsHubPageComponent },
          { path: 'new', title: 'New experiment', component: ObsNewExperimentPageComponent },
          { path: 'list', title: 'Experiments', component: ObsExperimentsListPageComponent },
          { path: 'baselines', title: 'Baselines', component: ObsBaselinesPageComponent },
          { path: 'baselines/new', title: 'New baseline', component: ObsNewBaselinePageComponent },
          { path: 'compare', title: 'Compare with baseline', component: ObsBaselineComparePageComponent },
          { path: 'regressions', title: 'Regressions', component: ObsRegressionsPageComponent },
          { path: 'regressions/:regressionId', title: 'Regression', component: ObsRegressionDetailPageComponent },
          { path: 'history', title: 'Experiment history', component: ObsExperimentHistoryPageComponent },
          { path: 'datasets', title: 'Test question sets', component: ObsDatasetsPageComponent },
          { path: 'datasets/:datasetId', title: 'Test question set', component: ObsDatasetPageComponent },
          { path: 'suites', title: 'Check suites', component: ObsSuitesPageComponent },
          { path: 'suites/new', title: 'New check suite', component: ObsNewSuitePageComponent },
          { path: 'judges', title: 'Judges', component: ObsJudgesPageComponent },
          { path: 'jobs', title: 'Check jobs', component: ObsJobsPageComponent },
          { path: 'artifacts', title: 'Check files', component: ObsEvalArtifactsPageComponent },
          { path: 'reviews', title: 'Human reviews', component: ObsReviewsPageComponent },
          { path: 'qualification', title: 'Judge qualification', component: ObsQualificationPageComponent },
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

  { path: '**', title: 'Page not found', component: ObsNotFoundPageComponent },
];
