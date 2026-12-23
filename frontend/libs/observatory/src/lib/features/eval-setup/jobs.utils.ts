import type { EvaluationDataset, EvaluationJob, EvaluationSuite } from '@aura/observatory-api-client';
import { formatClockTime } from '../../ui/obs-format';
import {
  attemptLabel,
  jobFailureCause,
  jobIsActive,
  jobIsFinishedBadly,
  jobProgress,
  jobStatusPill,
  suiteLabel,
  type PillWording,
} from './eval-setup-wording';

export interface JobRow {
  readonly job: EvaluationJob;
  readonly label: string;
  readonly meta: string;
  readonly pill: PillWording;
  readonly active: boolean;
  readonly finishedBadly: boolean;
  readonly cause: string;
  readonly progress: { readonly done: number; readonly total: number | null; readonly label: string } | null;
}

export function suiteOfJob(job: EvaluationJob, suites: ReadonlyArray<EvaluationSuite>): EvaluationSuite | undefined {
  return suites.find((suite) => suite.suiteId === job.suite.resourceId && suite.suiteVersion === job.suite.resourceVersion)
    ?? suites.find((suite) => suite.suiteId === job.suite.resourceId);
}

/** One row of Check jobs (W2ObsQExpJobs): plain label, meta line, status and progress. */
export function jobRow(job: EvaluationJob, suites: ReadonlyArray<EvaluationSuite>, datasets: ReadonlyArray<EvaluationDataset>, now: number = Date.now()): JobRow {
  const suite = suiteOfJob(job, suites);
  const label = suite ? suiteLabel(suite, datasets) : 'Check suite';
  const started = formatClockTime(job.createdAt, now);
  const finished = formatClockTime(job.updatedAt, now);
  const cause = jobFailureCause(job);
  const tries = job.attemptCount === 1 ? '1 try' : attemptLabel(job.attemptCount);
  let meta: string;
  let progress: JobRow['progress'] = null;
  switch (job.status) {
    case 'running':
      progress = jobProgress(job, suite?.caseBudget);
      meta = `Started ${started} · ${attemptLabel(job.attemptCount)}`;
      break;
    case 'queued':
      meta = `Queued ${started} · waiting to start`;
      break;
    case 'succeeded':
      meta = `${finished} · ${jobProgress(job, null).label}`;
      break;
    case 'cancelled':
      meta = `${finished} · ${cause}`;
      break;
    default:
      meta = `${finished} · ${tries} · ${cause}`;
  }
  return { job, label, meta, pill: jobStatusPill(job.status), active: jobIsActive(job), finishedBadly: jobIsFinishedBadly(job), cause, progress };
}

/** Jobs that were waiting or running before and are done now (for the "finished" toast). */
export function newlyFinished(previous: ReadonlyMap<string, EvaluationJob['status']>, jobs: ReadonlyArray<EvaluationJob>): ReadonlyArray<EvaluationJob> {
  return jobs.filter((job) => {
    const before = previous.get(job.jobId);
    return (before === 'queued' || before === 'running') && job.status === 'succeeded';
  });
}
