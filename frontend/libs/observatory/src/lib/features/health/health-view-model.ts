import type { HealthLandingSummary, UsageModelTotal, UsageReport, UsageTotals } from '@aura/observatory-api-client';
import type { AuraIconName } from '@aura/shared/ui';
import { formatDurationMs } from '../../observatory-models';
import { formatClockTime, formatCost, formatCount, formatPercent, formatRelativeTime, plural } from '../../ui/obs-format';
import type { ObsBarDatum } from '../../ui/charts/obs-bar-chart.component';

/**
 * Pure mapping from the Health landing summary to what the page says (OBS-H-13..18).
 * No Angular here so every wording rule has a spec.
 */

export type VerdictKind = 'ok' | 'needs_look' | 'cannot_check' | 'quiet';
export type HealthTone = 'success' | 'warning' | 'danger' | 'neutral';

export interface HealthContext {
  /** Browser clock, ms. */
  readonly now: number;
  /** The latest reload failed (we are showing the last good summary). */
  readonly loadFailed: boolean;
  /** The latest reload failed because the owner session ended. */
  readonly sessionEnded: boolean;
}

export interface VerdictView {
  readonly kind: VerdictKind;
  readonly title: string;
  readonly message: string;
  readonly tone: HealthTone;
  readonly icon: AuraIconName;
  /** "As of 10:12" when the numbers are old, otherwise null. */
  readonly asOf: string | null;
}

export type CheckStatus = 'met' | 'not_met' | 'unknown';

export interface CheckView {
  readonly rule: string;
  readonly value: string;
  readonly status: CheckStatus;
}

export interface ChecksView {
  readonly intro: string;
  readonly checks: readonly CheckView[];
  readonly closing: string;
  /** Where these rules differ from the full design (data the Observatory doesn't have yet). */
  readonly note: string;
}

/** Honest scope line under the checks: failures count since the day started; no alert rule yet. */
export const CHECKS_SCOPE_NOTE =
  "Failures are counted since the day started, not over the last hour. Open alerts and background check-ins aren't part of this verdict yet.";

/** Words per output token, the same estimate the service uses for `outputWordsEstimate`. */
export const WORDS_PER_TOKEN = 0.75;

const CHECK_STATUS_WORD: Record<CheckStatus, string> = { met: 'Met', not_met: 'Not met', unknown: 'Unknown' };
export function checkStatusWord(status: CheckStatus): string {
  return CHECK_STATUS_WORD[status];
}

/** "40 seconds", "34 minutes", "2 hours". */
export function ageWords(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return plural(seconds, 'second');
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return plural(minutes, 'minute');
  return plural(Math.floor(minutes / 60), 'hour');
}

/** Age of the newest observation right now: the server's age plus the time since the summary was made. */
export function dataAgeNow(summary: HealthLandingSummary, now: number): number | null {
  const age = summary.freshness.dataAgeMs;
  if (age === null || !Number.isFinite(age)) return null;
  const observedAt = Date.parse(summary.observedAt);
  const sinceSummary = Number.isNaN(observedAt) ? 0 : Math.max(0, now - observedAt);
  return age + sinceSummary;
}

/** True when the numbers are too old to judge: the server says so, or they aged past the limit since. */
export function isStale(summary: HealthLandingSummary, now: number): boolean {
  if (summary.freshness.stale) return true;
  const age = dataAgeNow(summary, now);
  return age === null || age > summary.freshness.staleAfterMs;
}

function finishedToday(summary: HealthLandingSummary): number {
  return summary.today.answers + summary.today.failures;
}

export function verdictKind(summary: HealthLandingSummary, context: HealthContext): VerdictKind {
  if (context.loadFailed || summary.verdict === 'cannot_check' || isStale(summary, context.now)) return 'cannot_check';
  if (summary.verdict === 'needs_look') return 'needs_look';
  if (finishedToday(summary) + summary.today.cancelled === 0) return 'quiet';
  return 'ok';
}

const VERDICT_PHRASE: Record<HealthLandingSummary['verdict'], string> = {
  ok: 'said everything was working',
  needs_look: 'said something needed a look',
  cannot_check: "couldn't check either",
};

function needsLookMessage(summary: HealthLandingSummary): string {
  const reasons = summary.reasons;
  if (reasons.includes('high_failure_rate')) return 'Aura is answering, but more answers than usual are failing.';
  if (reasons.includes('part_failing')) return 'Aura is answering, but a part of Aura keeps failing.';
  if (reasons.includes('stuck_work')) return 'Some work has been waiting or running for over an hour.';
  if (reasons.includes('observatory_degraded')) return 'Aura is answering, but the Observatory is running behind, so some numbers may be late.';
  return 'One of the checks below is not met.';
}

export function verdictView(summary: HealthLandingSummary, context: HealthContext): VerdictView {
  const kind = verdictKind(summary, context);
  const checked = `Checked ${formatRelativeTime(summary.observedAt, context.now)}.`;
  switch (kind) {
    case 'ok':
      return { kind, title: 'Everything is working', message: `Aura is answering normally and nothing is stuck. ${checked}`, tone: 'success', icon: 'circle-check', asOf: null };
    case 'needs_look':
      return { kind, title: 'Something needs a look', message: `${needsLookMessage(summary)} ${checked}`, tone: 'warning', icon: 'triangle-alert', asOf: null };
    case 'quiet':
      return { kind, title: 'No answers yet today', message: `Aura hasn't answered anything since the day started, so there's nothing to judge yet. ${checked}`, tone: 'neutral', icon: 'circle-help', asOf: null };
    case 'cannot_check':
      return { kind, title: "Can't check right now", message: cannotCheckMessage(summary, context), tone: 'danger', icon: 'circle-alert', asOf: `As of ${formatClockTime(lastNumbersAt(summary), context.now)}` };
  }
}

/** When the numbers on screen are from: the newest observation, else when the summary was made. */
export function lastNumbersAt(summary: HealthLandingSummary): string {
  return summary.freshness.latestObservationAt ?? summary.observedAt;
}

function cannotCheckMessage(summary: HealthLandingSummary, context: HealthContext): string {
  const lastCheck = `The last check, at ${formatClockTime(summary.observedAt, context.now)}, ${VERDICT_PHRASE[summary.verdict]}.`;
  if (context.sessionEnded) return `Your session ended, so we can't get fresh numbers. ${lastCheck}`;
  if (context.loadFailed) return `The Observatory didn't answer just now, so we can't get fresh numbers. ${lastCheck}`;
  if (summary.reasons.includes('observatory_unavailable')) return "The Observatory can't read its own numbers right now, so we can't tell whether Aura is working.";
  const age = dataAgeNow(summary, context.now);
  if (age === null) return "We don't have any numbers yet, so we can't tell whether Aura is working.";
  return `We haven't had fresh numbers for ${ageWords(age)}, so we can't tell whether Aura is working. ${lastCheck}`;
}

/** The "Based on 4 checks" explainer (OBS-H-14). Each rule maps to one `reasons` value. */
export function checksView(summary: HealthLandingSummary, context: HealthContext): ChecksView {
  const kind = verdictKind(summary, context);
  const checks = [failureCheck(summary), partsCheck(summary), stuckCheck(summary), freshnessCheck(summary, context.now)];
  const notMet = checks.filter((check) => check.status === 'not_met').length;
  const unknown = checks.filter((check) => check.status === 'unknown').length;
  if (kind === 'cannot_check') {
    const freshness = checks[3];
    return {
      intro: `We could only check these with the numbers from ${formatClockTime(lastNumbersAt(summary), context.now)}:`,
      checks,
      note: CHECKS_SCOPE_NOTE,
      closing: freshness.status === 'met'
        ? `Without fresh numbers we can't say "Everything is working", so this says "Can't check right now" instead of showing green.`
        : `Our numbers are too far behind, so this says "Can't check right now" instead of showing green.`,
    };
  }
  if (kind === 'needs_look') {
    return {
      intro: `"Everything is working" needs all ${checks.length} checks. ${formatCount(notMet)} ${notMet === 1 ? 'is' : 'are'} not met right now:`,
      checks,
      note: CHECKS_SCOPE_NOTE,
      closing: 'One check not met is enough to show "Something needs a look".',
    };
  }
  if (kind === 'quiet') {
    return {
      intro: `"Everything is working" needs all ${checks.length} checks. ${formatCount(unknown)} can't be judged yet:`,
      checks,
      note: CHECKS_SCOPE_NOTE,
      closing: "With no answers yet there's nothing to judge, so this isn't green.",
    };
  }
  return {
    intro: '"Everything is working" means all of these are true:',
    checks,
    note: CHECKS_SCOPE_NOTE,
    closing: `If we can't get fresh numbers, this says "Can't check right now" instead of showing green.`,
  };
}

function failureCheck(summary: HealthLandingSummary): CheckView {
  const rule = 'Fewer than 1 in 5 answers failed today';
  const finished = finishedToday(summary);
  if (finished === 0) return { rule, value: 'No answers yet today', status: 'unknown' };
  const ratio = summary.today.failures / finished;
  return {
    rule,
    value: `Now ${formatPercent(ratio, 1)} (${formatCount(summary.today.failures)} of ${formatCount(finished)})`,
    status: summary.reasons.includes('high_failure_rate') ? 'not_met' : 'met',
  };
}

function partsCheck(summary: HealthLandingSummary): CheckView {
  const rule = 'No part of Aura keeps failing (last hour)';
  const parts = summary.parts;
  if (!parts.length) return { rule, value: 'No errors reported in the last hour', status: summary.reasons.includes('part_failing') ? 'not_met' : 'met' };
  const failing = parts.filter((part) => part.state === 'failing').length;
  const degraded = parts.filter((part) => part.state === 'degraded').length;
  let value: string;
  if (failing) value = `${plural(failing, 'part')} failing`;
  else if (degraded) value = `${plural(degraded, 'part')} with some errors, none failing`;
  else value = `All ${plural(parts.length, 'part')} working`;
  return { rule, value, status: summary.reasons.includes('part_failing') ? 'not_met' : 'met' };
}

function stuckCheck(summary: HealthLandingSummary): CheckView {
  const rule = 'Nothing has been waiting or running for over an hour';
  const { stuck, waiting, inProgress } = summary.work;
  if (stuck > 0) return { rule, value: `${formatCount(stuck)} stuck`, status: 'not_met' };
  const value = waiting + inProgress === 0 ? 'Nothing waiting or running' : `${formatCount(inProgress)} running, ${formatCount(waiting)} waiting, none stuck`;
  return { rule, value, status: summary.reasons.includes('stuck_work') ? 'not_met' : 'met' };
}

function freshnessCheck(summary: HealthLandingSummary, now: number): CheckView {
  const limit = ageWords(summary.freshness.staleAfterMs);
  const rule = `Our numbers are less than ${limit} behind`;
  const age = dataAgeNow(summary, now);
  if (age === null) return { rule, value: 'No numbers yet', status: 'unknown' };
  const state = summary.freshness.observatoryState;
  const stateNote = state === 'healthy' ? '' : `, the Observatory is ${OBSERVATORY_STATE_WORD[state]}`;
  const met = !isStale(summary, now) && state === 'healthy';
  return { rule, value: `Now ${ageWords(age)}${stateNote}`, status: met ? 'met' : 'not_met' };
}

const OBSERVATORY_STATE_WORD: Record<HealthLandingSummary['freshness']['observatoryState'], string> = {
  healthy: 'healthy',
  delayed: 'running late',
  partial: 'missing some numbers',
  degraded: 'having trouble',
  unavailable: 'not answering',
};

/* Today (OBS-H-15) ---------------------------------------------------------------------- */

export interface TodayStripView {
  readonly label: string;
  readonly empty: boolean;
  readonly answers: string;
  readonly failed: string;
  readonly failures: number;
  readonly cancelled: string | null;
  readonly linkLabel: string;
}

export function todayStripView(summary: HealthLandingSummary, verdict: VerdictView): TodayStripView {
  const { answers, failures, cancelled } = summary.today;
  return {
    label: verdict.asOf ?? 'Today',
    empty: answers + failures + cancelled === 0,
    answers: plural(answers, 'answer'),
    failed: `${formatCount(failures)} failed`,
    failures,
    cancelled: cancelled > 0 ? `${formatCount(cancelled)} stopped` : null,
    linkLabel: failures > 0 ? 'See failed answers' : 'See problems',
  };
}

export interface TileView {
  readonly label: string;
  readonly value: string;
  readonly note: string;
  readonly tone: HealthTone;
}

export function speedTile(summary: HealthLandingSummary, verdict: VerdictView): TileView {
  const speed = summary.speed;
  if (speed.sampleCount === 0 || speed.p50Ms === null) {
    return { label: 'Speed', value: '—', note: withAsOf('No answers to time yet', verdict), tone: 'neutral' };
  }
  const parts = ['Typical answer.'];
  if (speed.p95Ms !== null) parts.push(`Slowest 1 in 20 took ${formatDurationMs(speed.p95Ms)} or more.`);
  if (speed.firstReplyP50Ms !== null) parts.push(`First words usually after ${formatDurationMs(speed.firstReplyP50Ms)}.`);
  return { label: 'Speed', value: formatDurationMs(speed.p50Ms), note: withAsOf(parts.join(' '), verdict), tone: 'neutral' };
}

export function waitingTile(summary: HealthLandingSummary, verdict: VerdictView): TileView {
  const { waiting, inProgress, stuck } = summary.work;
  let note: string;
  if (stuck > 0) note = `${formatCount(stuck)} stuck for over an hour. ${formatCount(inProgress)} in progress.`;
  else if (waiting + inProgress === 0) note = 'Nothing is waiting or running.';
  else note = `${formatCount(inProgress)} in progress, none stuck.`;
  return { label: 'Waiting in the queue', value: formatCount(waiting), note: withAsOf(note, verdict), tone: stuck > 0 ? 'warning' : 'neutral' };
}

export function backgroundTile(summary: HealthLandingSummary, verdict: VerdictView, now: number): TileView {
  const gauges = summary.work.background;
  if (!gauges.length) {
    return { label: 'Background work', value: 'Not reported', note: withAsOf('No background work reported in the last hour.', verdict), tone: 'neutral' };
  }
  const total = gauges.reduce((sum, gauge) => sum + (Number.isFinite(gauge.value) ? gauge.value : 0), 0);
  const latest = gauges.map((gauge) => gauge.observedAt).filter((at): at is string => at !== null).sort().at(-1) ?? null;
  const left = total === 0 ? 'Nothing left to do' : `${plural(total, 'item')} still to do`;
  const seen = latest ? ` Last reported ${formatRelativeTime(latest, now)}.` : '';
  return { label: 'Background work', value: formatCount(total), note: withAsOf(`${left} across ${plural(gauges.length, 'part')}.${seen}`, verdict), tone: 'neutral' };
}

function withAsOf(note: string, verdict: VerdictView): string {
  return verdict.asOf ? `${verdict.asOf}. ${note}` : note;
}

/* Needs a look (OBS-H-16) ----------------------------------------------------------------- */

export interface NeedsLookItemView {
  readonly key: string;
  readonly title: string;
  readonly detail: string;
  /** Mono part id shown after the detail, or null. */
  readonly partId: string | null;
  readonly source: string;
  readonly link: string | readonly string[];
  readonly queryParams: Record<string, string> | null;
  readonly tone: 'warning' | 'danger';
  readonly icon: AuraIconName;
}

export interface NeedsLookView {
  readonly items: readonly NeedsLookItemView[];
  readonly shown: number;
  readonly total: number;
}

export function needsLookView(summary: HealthLandingSummary): NeedsLookView {
  const items = summary.needsLook.slice(0, 3).map((item, index): NeedsLookItemView => {
    switch (item.kind) {
      case 'failed_runs':
        return {
          key: `failed-${index}`,
          title: `${plural(item.count, 'answer')} failed today`,
          detail: 'See which ones failed and what went wrong.',
          partId: null,
          source: 'Problems · Failed',
          link: '/problems',
          queryParams: null,
          tone: 'danger',
          icon: 'circle-x',
        };
      case 'part_failing':
        return {
          key: `part-${item.componentId ?? index}`,
          title: 'A part of Aura keeps failing',
          detail: `${plural(item.count, 'error')} in the last hour in`,
          partId: item.componentId,
          source: 'Parts of Aura',
          link: '/more/parts',
          queryParams: item.componentId ? { search: item.componentId } : null,
          tone: 'warning',
          icon: 'triangle-alert',
        };
      case 'stuck_work':
        return {
          key: `stuck-${index}`,
          title: item.count === 1 ? '1 run has been stuck for over an hour' : `${formatCount(item.count)} runs have been stuck for over an hour`,
          detail: 'Waiting or running for more than an hour without finishing.',
          partId: null,
          source: 'Problems',
          link: item.count === 1 && item.runId ? ['/problems', item.runId] : '/problems/all',
          queryParams: null,
          tone: 'warning',
          icon: 'clock',
        };
    }
  });
  const failingParts = summary.parts.filter((part) => part.state === 'failing').length;
  const total = Math.max(items.length, (summary.today.failures > 0 ? 1 : 0) + failingParts + (summary.work.stuck > 0 ? 1 : 0));
  return { items, shown: items.length, total };
}

/* Usage and cost (OBS-H-17, OBS-H-18) ------------------------------------------------------ */

export interface UsageModelView {
  readonly model: string;
  readonly words: string;
  readonly share: number;
  readonly shareText: string;
  readonly costText: string;
}

export interface UsageView {
  readonly empty: boolean;
  readonly totalWords: string;
  readonly busiest: string | null;
  readonly days: readonly ObsBarDatum[];
  readonly models: readonly UsageModelView[];
  readonly partial: boolean;
}

/** "about 41,000 words": rounded so the estimate doesn't look exact. */
export function aboutWords(words: number): string {
  const rounded = words >= 10_000 ? Math.round(words / 1000) * 1000 : words >= 1000 ? Math.round(words / 100) * 100 : Math.round(words);
  return `about ${plural(rounded, 'word')}`;
}

/** Day buckets ("YYYY-MM-DD", UTC) as bars of estimated words; the current UTC day reads "Today". */
export function usageDays(report: UsageReport | null, now: number): ObsBarDatum[] {
  if (!report) return [];
  const today = new Date(now).toISOString().slice(0, 10);
  return report.days.map((day) => {
    const isToday = day.day === today;
    const date = new Date(`${day.day}T12:00:00Z`);
    const label = isToday ? 'Today' : Number.isNaN(date.getTime()) ? day.day : date.toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' });
    return { label, value: Math.round(day.outputTokens * WORDS_PER_TOKEN), highlight: isToday };
  });
}

function modelCostText(model: UsageModelTotal, currency: string): string {
  if (model.pricing === 'local') return 'local';
  if (model.pricing === 'unpriced' || model.cost === null) return 'no price set';
  return formatCost(model.cost, currency);
}

/** By-model list: largest first, top 3 plus "Other" when there are more than 4. */
export function usageModels(models: readonly UsageModelTotal[], currency: string): UsageModelView[] {
  const total = models.reduce((sum, model) => sum + model.outputWordsEstimate, 0);
  const sorted = [...models].sort((a, b) => b.outputWordsEstimate - a.outputWordsEstimate);
  const share = (words: number) => (total > 0 ? words / total : 0);
  const view = (model: UsageModelTotal): UsageModelView => ({
    model: model.model,
    words: plural(model.outputWordsEstimate, 'word'),
    share: share(model.outputWordsEstimate),
    shareText: formatPercent(share(model.outputWordsEstimate)),
    costText: modelCostText(model, currency),
  });
  if (sorted.length <= 4) return sorted.map(view);
  const rest = sorted.slice(3);
  const restWords = rest.reduce((sum, model) => sum + model.outputWordsEstimate, 0);
  return [
    ...sorted.slice(0, 3).map(view),
    {
      model: `Other (${plural(rest.length, 'model')})`,
      words: plural(restWords, 'word'),
      share: share(restWords),
      shareText: formatPercent(share(restWords)),
      costText: '',
    },
  ];
}

export function usageView(summary: HealthLandingSummary, report: UsageReport | null, now: number): UsageView {
  const usage = summary.usageLast7Days;
  const days = usageDays(report, now);
  const busiestDay = days.reduce<ObsBarDatum | null>((best, day) => (day.value > 0 && (!best || day.value >= best.value) ? day : best), null);
  const totalWords = usage.totals.outputWordsEstimate;
  return {
    empty: totalWords === 0 && usage.totals.outputTokens === 0,
    totalWords: aboutWords(totalWords),
    busiest: busiestDay ? `Busiest day was ${busiestDay.label === 'Today' ? 'today' : busiestDay.label}.` : null,
    days,
    models: usageModels(usage.models, usage.currency),
    partial: usage.partial,
  };
}

export interface CostView {
  readonly value: string;
  readonly note: string;
  readonly tracked: boolean;
}

/** Cost from `usageLast7Days.totals`: full estimate, "at least" a known part, or "Not tracked yet". */
export function costView(totals: UsageTotals, models: readonly UsageModelTotal[], currency: string): CostView {
  const anyPriced = models.some((model) => model.pricing === 'priced');
  const anyLocal = models.some((model) => model.pricing === 'local');
  if (totals.cost !== null) {
    if (!anyPriced && anyLocal) return { value: formatCost(0, currency), note: 'Only local models were used, and they cost nothing to run.', tracked: true };
    if (!anyPriced && !anyLocal) return { value: formatCost(0, currency), note: 'Nothing was used in the last 7 days.', tracked: true };
    const local = anyLocal ? ' Local models count as free.' : '';
    return { value: formatCost(totals.cost, currency), note: `Estimated from token counts and the model price list.${local}`, tracked: true };
  }
  const unpriced = totals.unpricedModels.length ? totals.unpricedModels.join(', ') : 'some models';
  if (anyPriced && totals.knownCost > 0) {
    return { value: `at least ${formatCost(totals.knownCost, currency)}`, note: `No price is set for ${unpriced}, so the real cost is higher.`, tracked: true };
  }
  return { value: 'Not tracked yet', note: `No price is set for ${unpriced}, so we can't estimate the cost yet.`, tracked: false };
}
