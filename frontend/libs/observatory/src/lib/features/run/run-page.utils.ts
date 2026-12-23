import type { RunDetail, RunSummary } from '@aura/observatory-api-client';
import { formatDurationMs } from '../../observatory-models';
import { formatClockTime } from '../../ui/obs-format';

export type CompareLink = {
  readonly path: string;
  readonly queryParams: Readonly<Record<string, string>>;
  readonly label: string;
  readonly hint: string;
};

/** "Compare with a good run" (OBS-P-23): /more/compare?left=<this run>&right=<good run>. */
export function compareLink(runId: string, goodRun: Pick<RunSummary, 'runId'> | null): CompareLink {
  if (goodRun) {
    return {
      path: '/more/compare',
      queryParams: { left: runId, right: goodRun.runId },
      label: 'Compare with a good run',
      hint: 'Picks a recent run that worked, with the same model and part of Aura. You can change both runs there.',
    };
  }
  return {
    path: '/more/compare',
    queryParams: { left: runId },
    label: 'Compare runs',
    hint: 'No recent good run with the same model and part of Aura. Choose the other run yourself.',
  };
}

/** "Started 10:42 · took 30.6 s" / "Started 26 Nov, 09:15 · 6 min so far". */
export function runSubtitle(run: Pick<RunDetail, 'startedAt' | 'durationMs' | 'status'>, now: number = Date.now()): string {
  const started = `Started ${formatClockTime(run.startedAt, now)}`;
  if (run.status === 'running' || run.status === 'queued') {
    const elapsed = now - Date.parse(run.startedAt);
    return Number.isFinite(elapsed) && elapsed >= 0 ? `${started} · ${formatDurationMs(elapsed)} so far` : started;
  }
  return run.durationMs === null ? started : `${started} · took ${formatDurationMs(run.durationMs)}`;
}

/** "Chat answers, Memory" from component ids (plain names are a backend gap; ids read best spaced). */
export function partOfAuraLabel(componentIds: ReadonlyArray<string>): string {
  if (!componentIds.length) return 'Not recorded';
  return componentIds.map((id) => {
    const words = id.replace(/^aura[._-]/, '').replace(/[._-]+/g, ' ').trim();
    return words ? words.charAt(0).toUpperCase() + words.slice(1) : id;
  }).join(', ');
}
