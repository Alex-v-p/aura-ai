import { describe, expect, it } from 'vitest';
import { formatClockTime } from '../../ui/obs-format';
import { FIXED_NOW, model, summary, usageReport } from './health-test-fixtures';
import {
  aboutWords,
  ageWords,
  backgroundTile,
  checksView,
  costView,
  needsLookView,
  speedTile,
  todayStripView,
  usageDays,
  usageModels,
  usageView,
  verdictView,
  waitingTile,
  type HealthContext,
} from './health-view-model';

const fresh: HealthContext = { now: FIXED_NOW, loadFailed: false, sessionEnded: false };

describe('verdictView', () => {
  it('says everything is working on fresh ok data', () => {
    const view = verdictView(summary(), fresh);
    expect(view).toMatchObject({ kind: 'ok', title: 'Everything is working', tone: 'success', asOf: null });
    expect(view.message).toBe('Aura is answering normally and nothing is stuck. Checked 2 min ago.');
  });

  it('says something needs a look and names the first reason', () => {
    const view = verdictView(summary({ verdict: 'needs_look', reasons: ['high_failure_rate', 'stuck_work'] }), fresh);
    expect(view.kind).toBe('needs_look');
    expect(view.title).toBe('Something needs a look');
    expect(view.message).toContain('more answers than usual are failing');
  });

  it('never shows green on stale data, even when the server says ok', () => {
    const stale = summary({ freshness: { stale: true } });
    expect(verdictView(stale, fresh).kind).toBe('cannot_check');
    // Fresh when loaded, but 20 minutes have passed without a reload.
    const aged = verdictView(summary(), { ...fresh, now: FIXED_NOW + 20 * 60_000 });
    expect(aged.kind).toBe('cannot_check');
    expect(aged.message).toContain("We haven't had fresh numbers for 22 minutes");
    expect(aged.asOf).toBe(`As of ${formatClockTime('2026-11-26T10:41:20Z', FIXED_NOW + 20 * 60_000)}`);
  });

  it("can't check when the reload failed, with the last good verdict", () => {
    const view = verdictView(summary(), { ...fresh, loadFailed: true });
    expect(view.title).toBe("Can't check right now");
    expect(view.message).toContain("The Observatory didn't answer just now");
    expect(view.message).toContain('said everything was working');
  });

  it('asks to sign in when the session ended', () => {
    expect(verdictView(summary(), { ...fresh, loadFailed: true, sessionEnded: true }).message).toMatch(/^Your session ended/);
  });

  it('follows the server cannot_check verdict', () => {
    const view = verdictView(summary({ verdict: 'cannot_check', reasons: ['observatory_unavailable'] }), fresh);
    expect(view.kind).toBe('cannot_check');
    expect(view.message).toContain("can't read its own numbers");
  });

  it('is grey, not green, with no answers yet today', () => {
    const view = verdictView(summary({ today: { answers: 0, failures: 0, cancelled: 0 } }), fresh);
    expect(view).toMatchObject({ kind: 'quiet', title: 'No answers yet today', tone: 'neutral' });
  });
});

describe('checksView', () => {
  it('lists 4 met checks with values when everything works', () => {
    const view = checksView(summary(), fresh);
    expect(view.intro).toBe('"Everything is working" means all of these are true:');
    expect(view.checks.map((check) => check.status)).toEqual(['met', 'met', 'met', 'met']);
    expect(view.checks[0].value).toBe('Now 1.4% (3 of 214)');
    expect(view.checks[1].value).toBe('All 1 part working');
    expect(view.checks[2].value).toBe('1 running, 0 waiting, none stuck');
    expect(view.checks[3]).toMatchObject({ rule: 'Our numbers are less than 15 minutes behind', value: 'Now 2 minutes' });
  });

  it('marks the rule behind each reason as not met', () => {
    const view = checksView(summary({
      verdict: 'needs_look',
      reasons: ['high_failure_rate', 'part_failing', 'stuck_work'],
      today: { answers: 10, failures: 5 },
      parts: [{ componentId: 'aura.tools.calendar', state: 'failing', observations: 9, failures: 6, lastSeenAt: null }],
      work: { stuck: 2 },
    }), fresh);
    expect(view.checks.map((check) => check.status)).toEqual(['not_met', 'not_met', 'not_met', 'met']);
    expect(view.intro).toContain('3 are not met right now');
    expect(view.checks[1].value).toBe('1 part failing');
    expect(view.checks[2].value).toBe('2 stuck');
  });

  it('marks the failure rule unknown with no answers yet', () => {
    const view = checksView(summary({ today: { answers: 0, failures: 0, cancelled: 0 } }), fresh);
    expect(view.checks[0]).toMatchObject({ value: 'No answers yet today', status: 'unknown' });
    expect(view.closing).toBe("With no answers yet there's nothing to judge, so this isn't green.");
  });

  it('shows freshness not met on stale or unhealthy Observatory data', () => {
    const stale = checksView(summary({ freshness: { stale: true, dataAgeMs: 34 * 60_000 } }), fresh);
    expect(stale.checks[3].status).toBe('not_met');
    expect(stale.intro).toMatch(/^We could only check these with the numbers from/);
    const delayed = checksView(summary({ verdict: 'needs_look', reasons: ['observatory_degraded'], freshness: { observatoryState: 'delayed' } }), fresh);
    expect(delayed.checks[3]).toMatchObject({ status: 'not_met', value: 'Now 2 minutes, the Observatory is running late' });
    const missing = checksView(summary({ freshness: { dataAgeMs: null, latestObservationAt: null } }), fresh);
    expect(missing.checks[3]).toMatchObject({ status: 'unknown', value: 'No numbers yet' });
  });
});

describe('today', () => {
  it('builds the strip and links failed answers', () => {
    const view = summary({ today: { answers: 211, failures: 3, cancelled: 2 } });
    const strip = todayStripView(view, verdictView(view, fresh));
    expect(strip).toMatchObject({ label: 'Today', answers: '211 answers', failed: '3 failed', cancelled: '2 stopped', linkLabel: 'See failed answers', empty: false });
    const calm = summary({ today: { answers: 5, failures: 0 } });
    expect(todayStripView(calm, verdictView(calm, fresh)).linkLabel).toBe('See problems');
  });

  it('labels old numbers "As of"', () => {
    const view = summary();
    const strip = todayStripView(view, verdictView(view, { ...fresh, loadFailed: true }));
    expect(strip.label).toMatch(/^As of /);
  });

  it('describes speed, waiting and background work', () => {
    const view = summary();
    const verdict = verdictView(view, fresh);
    expect(speedTile(view, verdict)).toMatchObject({ value: '1.20 s' });
    expect(speedTile(view, verdict).note).toBe('Typical answer. Slowest 1 in 20 took 4.80 s or more. First words usually after 400 ms.');
    const none = summary({ speed: { sampleCount: 0, p50Ms: null } });
    expect(speedTile(none, verdict)).toMatchObject({ value: '—', note: 'No answers to time yet' });
    expect(waitingTile(summary({ work: { waiting: 4, inProgress: 2, stuck: 1 } }), verdict)).toMatchObject({ value: '4', tone: 'warning', note: '1 stuck for over an hour. 2 in progress.' });
    expect(waitingTile(summary({ work: { waiting: 0, inProgress: 0 } }), verdict).note).toBe('Nothing is waiting or running.');
    expect(backgroundTile(view, verdict, FIXED_NOW)).toMatchObject({ value: '2', note: '2 items still to do across 1 part. Last reported 3 min ago.' });
    expect(backgroundTile(summary({ work: { background: [] } }), verdict, FIXED_NOW).value).toBe('Not reported');
  });
});

describe('needsLookView', () => {
  it('links each kind to where it is fixed', () => {
    const view = needsLookView(summary({
      today: { failures: 14 },
      parts: [
        { componentId: 'aura.tools.calendar', state: 'failing', observations: 9, failures: 6, lastSeenAt: null },
        { componentId: 'aura.tools.search', state: 'failing', observations: 9, failures: 4, lastSeenAt: null },
      ],
      work: { stuck: 1 },
      needsLook: [
        { kind: 'failed_runs', count: 14, componentId: null, runId: null },
        { kind: 'part_failing', count: 6, componentId: 'aura.tools.calendar', runId: null },
        { kind: 'stuck_work', count: 1, componentId: null, runId: '0b0f3a52-8c1d-4f6e-9a7b-2d3c4e5f6a7b' },
      ],
    }));
    expect(view.items.map((item) => item.link)).toEqual(['/problems', '/more/parts', ['/problems', '0b0f3a52-8c1d-4f6e-9a7b-2d3c4e5f6a7b']]);
    expect(view.items[0].title).toBe('14 answers failed today');
    expect(view.items[1]).toMatchObject({ partId: 'aura.tools.calendar', queryParams: { search: 'aura.tools.calendar' } });
    expect(view.items[2].title).toBe('1 run has been stuck for over an hour');
    expect(view).toMatchObject({ shown: 3, total: 4 });
  });

  it('sends several stuck runs to all runs', () => {
    const view = needsLookView(summary({ needsLook: [{ kind: 'stuck_work', count: 3, componentId: null, runId: 'r' }], today: { failures: 0 }, work: { stuck: 3 } }));
    expect(view.items[0].link).toBe('/problems/all');
    expect(view.total).toBe(1);
  });

  it('is empty when nothing needs a look', () => {
    expect(needsLookView(summary({ needsLook: [], today: { failures: 0 } }))).toEqual({ items: [], shown: 0, total: 0 });
  });
});

describe('usage', () => {
  it('rounds the total so it reads as an estimate', () => {
    expect(aboutWords(41_234)).toBe('about 41,000 words');
    expect(aboutWords(4_260)).toBe('about 4,300 words');
    expect(aboutWords(1)).toBe('about 1 word');
  });

  it('turns day buckets into words per day with today highlighted', () => {
    const days = usageDays(usageReport({ '2026-11-24': 4000, '2026-11-25': 0, '2026-11-26': 8000 }), FIXED_NOW);
    expect(days).toEqual([
      { label: 'Tue', value: 3000, highlight: false },
      { label: 'Wed', value: 0, highlight: false },
      { label: 'Today', value: 6000, highlight: true },
    ]);
    expect(usageDays(null, FIXED_NOW)).toEqual([]);
  });

  it('names the busiest day and flags partial usage', () => {
    const view = usageView(summary({ usageLast7Days: { partial: true } }), usageReport({ '2026-11-25': 9000, '2026-11-26': 100 }), FIXED_NOW);
    expect(view.busiest).toBe('Busiest day was Wed.');
    expect(view.partial).toBe(true);
    expect(view.totalWords).toBe('about 4,200 words');
    expect(view.empty).toBe(false);
  });

  it('lists models largest first with pricing words, folding extras into Other', () => {
    const models = usageModels([
      model({ model: 'a', outputWordsEstimate: 10, pricing: 'local', cost: 0 }),
      model({ model: 'b', outputWordsEstimate: 40, pricing: 'unpriced', cost: null }),
      model({ model: 'c', outputWordsEstimate: 30, cost: 0.5 }),
      model({ model: 'd', outputWordsEstimate: 15 }),
      model({ model: 'e', outputWordsEstimate: 5 }),
    ], 'EUR');
    expect(models.map((item) => item.model)).toEqual(['b', 'c', 'd', 'Other (2 models)']);
    expect(models[0]).toMatchObject({ costText: 'no price set', shareText: '40%' });
    expect(models[1].costText).toBe('€0.50');
    expect(models[3]).toMatchObject({ words: '15 words', shareText: '15%' });
    expect(usageModels([model({ model: 'local', pricing: 'local', cost: 0 })], 'EUR')[0].costText).toBe('local');
  });
});

describe('costView', () => {
  const totals = summary().usageLast7Days.totals;

  it('shows the full estimate when every model is priced', () => {
    expect(costView(totals, [model()], 'EUR')).toEqual({ value: '€1.32', note: 'Estimated from token counts and the model price list.', tracked: true });
  });

  it('says local models are free', () => {
    expect(costView({ ...totals, cost: 0, knownCost: 0 }, [model({ pricing: 'local', cost: 0 })], 'EUR').note).toBe('Only local models were used, and they cost nothing to run.');
    expect(costView(totals, [model(), model({ pricing: 'local', cost: 0 })], 'EUR').note).toContain('Local models count as free.');
  });

  it('shows "at least" the known part when some models have no price', () => {
    const view = costView({ ...totals, cost: null, knownCost: 0.42, costComplete: false, unpricedModels: ['gpt-5'] }, [model(), model({ model: 'gpt-5', pricing: 'unpriced', cost: null })], 'EUR');
    expect(view).toEqual({ value: 'at least €0.42', note: 'No price is set for gpt-5, so the real cost is higher.', tracked: true });
  });

  it('is "Not tracked yet" when no model has a price', () => {
    const view = costView({ ...totals, cost: null, knownCost: 0, costComplete: false, unpricedModels: ['gpt-5'] }, [model({ model: 'gpt-5', pricing: 'unpriced', cost: null })], 'EUR');
    expect(view).toMatchObject({ value: 'Not tracked yet', tracked: false });
  });
});

describe('ageWords', () => {
  it('reads seconds, minutes and hours', () => {
    expect(ageWords(40_000)).toBe('40 seconds');
    expect(ageWords(34 * 60_000)).toBe('34 minutes');
    expect(ageWords(2 * 3_600_000)).toBe('2 hours');
  });
});
