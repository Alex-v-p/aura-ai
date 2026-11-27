import type {
  EvaluationDatasetPage,
  EvaluationJobPage,
  EvaluationQualificationPage,
  EvaluationReviewPage,
} from '@aura/observatory-api-client';
import { formatCount } from '../../ui/obs-format';
import type { ExperimentWorkspaceData } from './experiment-workspace.store';
import { EXPERIMENTS_SECTION_GROUPS, type ExperimentsSectionGroup } from './experiments-sections';

/**
 * Hub summary (OBS-Q-19): counts per group card, put together from the list endpoints (there is
 * no summary endpoint, see backend-assumptions). A page with a next cursor reads "100+".
 */

export interface HubExtraData {
  readonly datasets: EvaluationDatasetPage | null;
  readonly jobs: EvaluationJobPage | null;
  readonly reviews: EvaluationReviewPage | null;
  readonly qualifications: EvaluationQualificationPage | null;
}

export const HUB_EXTRA_SOURCES = ['datasets', 'jobs', 'reviews', 'qualifications'] as const;
export type HubExtraSource = (typeof HUB_EXTRA_SOURCES)[number];

export const HUB_EXTRA_LABELS: Record<HubExtraSource, string> = {
  datasets: 'question sets',
  jobs: 'check jobs',
  reviews: 'reviews',
  qualifications: 'judge qualification',
};

export interface HubFact {
  /** "6 question sets"; null page reads "Couldn't load …". */
  readonly text: string;
  readonly tone: 'neutral' | 'info' | 'warning' | 'danger';
}

export interface HubCard {
  readonly group: ExperimentsSectionGroup;
  readonly facts: readonly HubFact[];
}

type AnyPage = { readonly items: readonly unknown[]; readonly nextCursor: string | null } | null | undefined;

/** "6 question sets", "100+ judges" (more pages exist), or null when the source did not answer. */
export function pageCount(page: AnyPage, singular: string, pluralForm = `${singular}s`, predicate?: (item: never) => boolean): string | null {
  if (!page) return null;
  const count = predicate ? page.items.filter((item) => predicate(item as never)).length : page.items.length;
  const more = Boolean(page.nextCursor);
  const noun = count === 1 && !more ? singular : pluralForm;
  return `${formatCount(count)}${more ? '+' : ''} ${noun}`;
}

const fact = (text: string | null, missing: string, tone: HubFact['tone'] = 'neutral'): HubFact =>
  text === null ? { text: `Couldn't load ${missing}`, tone: 'warning' } : { text, tone };

export function hubCards(data: ExperimentWorkspaceData, extra: HubExtraData): readonly HubCard[] {
  const [setup, running, judging, experiments] = EXPERIMENTS_SECTION_GROUPS;
  const jobs = extra.jobs;
  const jobFacts: HubFact[] = jobs
    ? [
        { text: `${pageCount(jobs, 'running', 'running', (job: { status: string }) => job.status === 'running')}`, tone: 'info' },
        { text: `${pageCount(jobs, 'waiting', 'waiting', (job: { status: string }) => job.status === 'queued')}`, tone: 'neutral' },
        { text: `${pageCount(jobs, 'failed', 'failed', (job: { status: string }) => job.status === 'failed' || job.status === 'deadline')}`, tone: 'neutral' },
      ]
    : [fact(null, 'check jobs')];
  return [
    {
      group: setup,
      facts: [
        fact(pageCount(extra.datasets, 'question set'), 'question sets'),
        fact(pageCount(data.suites, 'check suite'), 'check suites'),
        fact(pageCount(data.evaluators, 'judge'), 'judges'),
      ],
    },
    { group: running, facts: jobFacts },
    {
      group: judging,
      facts: [
        fact(pageCount(extra.reviews, 'review'), 'reviews'),
        fact(pageCount(extra.qualifications, 'trusted AI judge', 'trusted AI judges', (item: { state: string }) => item.state === 'qualified'), 'judge qualification'),
      ],
    },
    {
      group: experiments,
      facts: [
        fact(pageCount(data.experiments, 'experiment'), 'experiments'),
        fact(pageCount(data.baselines, 'baseline in use', 'baselines in use', (item: { state: string }) => item.state === 'promoted'), 'baselines'),
        fact(pageCount(data.regressions, 'got worse', 'got worse', (item: { decision: string }) => item.decision === 'regressed'), 'regressions', data.regressions?.items.some((item) => item.decision === 'regressed') ? 'danger' : 'neutral'),
      ],
    },
  ];
}

/** "1 running" note for the section list, when jobs are running. */
export function runningJobsBadge(jobs: EvaluationJobPage | null): string | null {
  const running = jobs?.items.filter((job) => job.status === 'running').length ?? 0;
  return running ? `${formatCount(running)} running` : null;
}
