/**
 * The section list of More › Experiments and baselines (OBS-Q-19, boards W2ObsQExp*): four groups
 * and the Overview. Shared with eval-setup (A10) through `ObsExperimentsLayoutComponent`.
 */
export type ExperimentsSectionId =
  | 'overview'
  | 'datasets' | 'suites' | 'judges' | 'artifacts'
  | 'jobs'
  | 'reviews' | 'qualification'
  | 'list' | 'baselines' | 'compare' | 'regressions' | 'history';

export interface ExperimentsSection {
  readonly id: ExperimentsSectionId;
  readonly label: string;
  readonly route: string;
}

export interface ExperimentsSectionGroup {
  readonly id: string;
  readonly label: string;
  /** One line for the hub's group card. */
  readonly description: string;
  readonly sections: readonly ExperimentsSection[];
}

export const EXPERIMENTS_HUB_ROUTE = '/more/experiments';

const at = (path: string): string => `${EXPERIMENTS_HUB_ROUTE}/${path}`;

export const EXPERIMENTS_OVERVIEW: ExperimentsSection = { id: 'overview', label: 'Overview', route: EXPERIMENTS_HUB_ROUTE };

export const EXPERIMENTS_SECTION_GROUPS: readonly ExperimentsSectionGroup[] = [
  {
    id: 'setup',
    label: 'Test setup',
    description: 'The questions Aura is tested on, how they are grouped, and who marks the answers.',
    sections: [
      { id: 'datasets', label: 'Test question sets', route: at('datasets') },
      { id: 'suites', label: 'Check suites', route: at('suites') },
      { id: 'judges', label: 'Judges', route: at('judges') },
      { id: 'artifacts', label: 'Check files', route: at('artifacts') },
    ],
  },
  {
    id: 'running',
    label: 'Running checks',
    description: 'Checks that are waiting, running or finished.',
    sections: [{ id: 'jobs', label: 'Check jobs', route: at('jobs') }],
  },
  {
    id: 'judging',
    label: 'Checking the judges',
    description: 'Your own reviews of scores, and which AI judges are trusted to mark answers.',
    sections: [
      { id: 'reviews', label: 'Human reviews', route: at('reviews') },
      { id: 'qualification', label: 'Judge qualification', route: at('qualification') },
    ],
  },
  {
    id: 'experiments',
    label: 'Experiments',
    description: 'Compare two versions of Aura on the same questions before you switch.',
    sections: [
      { id: 'list', label: 'Experiments', route: at('list') },
      { id: 'baselines', label: 'Baselines', route: at('baselines') },
      { id: 'compare', label: 'Compare with baseline', route: at('compare') },
      { id: 'regressions', label: 'Regressions', route: at('regressions') },
      { id: 'history', label: 'History', route: at('history') },
    ],
  },
];

export const ALL_EXPERIMENTS_SECTIONS: readonly ExperimentsSection[] = [
  EXPERIMENTS_OVERVIEW,
  ...EXPERIMENTS_SECTION_GROUPS.flatMap((group) => group.sections),
];

export function experimentsSection(id: ExperimentsSectionId): ExperimentsSection {
  return ALL_EXPERIMENTS_SECTIONS.find((section) => section.id === id) ?? EXPERIMENTS_OVERVIEW;
}
