import type { ActiveResearchDetail, ResearchBudget } from '@aura/aura-api-client';
import { describe, expect, it } from 'vitest';
import {
  BUDGET_FIELDS, LIBRARY_TABS, budgetError, budgetErrors, deletionView, depthDescription, depthLabel, extensionChoices, failureReasonLabel, formatAgo, formatDay, formatDayTime,
  formatMinutesUsed, fromDisplay, hostOf, isActiveResearch, isAllowedSeedUrl, isSafeResearchOpaqueUuid, isValidResearchRetrievedAt, parseResearchReport, plural, researchProgress,
  researchReason, researchStatus, researchSteps, researchSupportReference, safeResearchUrl, stepIndex, toDisplay,
} from './research-view';

const admitted: ResearchBudget = { wallTimeSeconds: 300, fetchedSources: 12, searchRequests: 16, browserPages: 2, modelCalls: 4 };
const zero: ResearchBudget = { wallTimeSeconds: 0, fetchedSources: 0, searchRequests: 0, browserPages: 0, modelCalls: 0 };

function active(overrides: Partial<ActiveResearchDetail> = {}): ActiveResearchDetail {
  return {
    id: 'research-1', taskRef: { taskId: 'task-1' }, mode: 'auto', stage: 'fetching', outcome: null, contentState: 'active', version: 1,
    capabilities: { canCancel: true, canExtend: false, canDelete: true, canRetryCleanup: false, canReconcileCleanup: false },
    createdAt: '2026-11-26T10:00:00Z', updatedAt: '2026-11-26T10:00:00Z', finishedAt: null, question: 'Best e-bikes under €2,000 for a 15 km commute',
    admittedBudget: admitted, consumedBudget: { ...zero }, extensionAccepted: false, sourceCount: 0, failureClass: null, artifactRefs: [], citations: [],
    ...overrides,
  };
}

describe('LIBRARY_TABS and depths', () => {
  it('lists the three Library hub route tabs in order', () => {
    expect(LIBRARY_TABS).toEqual([
      { id: 'files', label: 'Files', route: '/documents' },
      { id: 'research', label: 'Research', route: '/research' },
      { id: 'made', label: 'Made by Aura', route: '/artifacts' },
    ]);
  });

  it('labels the depths with the design names', () => {
    expect(depthLabel('quick')).toBe('Quick');
    expect(depthLabel('auto')).toBe('Standard');
    expect(depthLabel('deep')).toBe('Deep');
    expect(depthLabel('agent_led')).toBe('Let Aura decide');
  });

  it('describes a depth from the server defaults and marks Standard as recommended', () => {
    expect(depthDescription('auto', { ...admitted, wallTimeSeconds: 300, fetchedSources: 12 })).toBe('About 5 min · 12 sources · recommended');
    expect(depthDescription('quick', { ...admitted, wallTimeSeconds: 90, fetchedSources: 5 })).toBe('About 2 min · 5 sources');
    expect(depthDescription('deep', { ...admitted, wallTimeSeconds: 20, fetchedSources: 1 })).toBe('About 1 min · 1 source');
  });
});

describe('steps and progress', () => {
  it('maps every stage to a step index, terminal past the last step', () => {
    expect(stepIndex('queued')).toBe(0);
    expect(stepIndex('planning')).toBe(0);
    expect(stepIndex('searching')).toBe(1);
    expect(stepIndex('fetching')).toBe(2);
    expect(stepIndex('validating_evidence')).toBe(3);
    expect(stepIndex('synthesizing')).toBe(4);
    expect(stepIndex('persisting')).toBe(4);
    expect(stepIndex('draining')).toBe(4);
    expect(stepIndex('terminal')).toBe(5);
  });

  it('marks done / now / todo with honest sub-lines while reading sources', () => {
    const steps = researchSteps('fetching', active({ consumedBudget: { ...zero, searchRequests: 9, fetchedSources: 6 } }));
    expect(steps.map((step) => [step.number, step.long, step.state, step.detail])).toEqual([
      [1, 'Planning', 'done', null],
      [2, 'Searching the web', 'done', '9 searches so far'],
      [3, 'Reading sources', 'now', 'Opening the most useful pages first'],
      [4, 'Checking facts', 'todo', null],
      [5, 'Writing the report', 'todo', null],
    ]);
  });

  it('shows the planning sub-line while queued and no search count without a detail', () => {
    const steps = researchSteps('queued');
    expect(steps[0]).toMatchObject({ state: 'now', detail: 'Working out what to look for' });
    expect(steps.slice(1).every((step) => step.state === 'todo' && step.detail === null)).toBe(true);
    expect(researchSteps('searching')[1]).toMatchObject({ state: 'now', detail: null });
  });

  it('uses the singular for one search', () => {
    expect(researchSteps('searching', active({ consumedBudget: { ...zero, searchRequests: 1 } }))[1].detail).toBe('1 search so far');
  });

  it('marks every step done once the research is terminal', () => {
    const steps = researchSteps('terminal', active({ consumedBudget: { ...zero, searchRequests: 4 } }));
    expect(steps.every((step) => step.state === 'done')).toBe(true);
    expect(steps[1].detail).toBe('4 searches so far');
    expect(steps[0].detail).toBeNull();
    expect(steps[2].detail).toBeNull();
  });

  it('counts sources in the headline while reading', () => {
    const view = researchProgress('fetching', active({ consumedBudget: { ...zero, fetchedSources: 6 } }));
    expect(view).toEqual({ headline: 'Reading sources · 6 of 12', label: 'Reading sources, 6 of 12', percent: 50, stepNumber: 3, totalSteps: 5 });
  });

  it('never shows more sources read than admitted', () => {
    expect(researchProgress('fetching', active({ consumedBudget: { ...zero, fetchedSources: 15 } }))).toMatchObject({ headline: 'Reading sources · 12 of 12', percent: 60 });
    // The bar never goes backwards: reading interpolates inside its own step slot.
    const order = [researchProgress('searching').percent, researchProgress('fetching', active({ consumedBudget: { ...zero, fetchedSources: 0 } })).percent, researchProgress('fetching', active({ consumedBudget: { ...zero, fetchedSources: 12 } })).percent, researchProgress('validating_evidence').percent];
    expect(order).toEqual([20, 40, 60, 60]);
  });

  it('falls back to the step number when there is no source count', () => {
    expect(researchProgress('planning')).toEqual({ headline: 'Planning · step 1 of 5', label: 'Planning, step 1 of 5', percent: 0, stepNumber: 1, totalSteps: 5 });
    expect(researchProgress('fetching', null).headline).toBe('Reading sources · step 3 of 5');
    expect(researchProgress('fetching', active({ admittedBudget: { ...admitted, fetchedSources: 0 } })).headline).toBe('Reading sources · step 3 of 5');
    expect(researchProgress('validating_evidence', active()).headline).toBe('Checking facts · step 4 of 5');
    expect(researchProgress('synthesizing').headline).toBe('Writing report · step 5 of 5');
  });

  it('clamps a terminal stage to the last step', () => {
    expect(researchProgress('terminal')).toMatchObject({ headline: 'Writing report · step 5 of 5', stepNumber: 5, percent: 80 });
  });
});

describe('researchStatus', () => {
  it('maps outcomes to pills', () => {
    expect(researchStatus({ outcome: null, contentState: 'active' })).toEqual({ kind: 'running', label: 'Running', tone: 'info' });
    expect(researchStatus({ outcome: 'completed', contentState: 'active' })).toEqual({ kind: 'finished', label: 'Finished', tone: 'success' });
    expect(researchStatus({ outcome: 'partial', contentState: 'active' })).toMatchObject({ kind: 'partly_done', label: 'Partly done', tone: 'warning' });
    expect(researchStatus({ outcome: 'budget_exhausted', contentState: 'active' })).toMatchObject({ kind: 'partly_done', label: 'Partly done' });
    expect(researchStatus({ outcome: 'canceled', contentState: 'active' })).toEqual({ kind: 'stopped', label: 'Stopped', tone: 'neutral' });
    expect(researchStatus({ outcome: 'failed', contentState: 'active' })).toEqual({ kind: 'not_finished', label: "Didn't finish", tone: 'danger' });
    expect(researchStatus({ outcome: 'interrupted', contentState: 'active' })).toMatchObject({ kind: 'not_finished' });
  });

  it('lets the deletion state win over the outcome', () => {
    expect(researchStatus({ outcome: 'completed', contentState: 'deletion_pending' })).toEqual({ kind: 'deleting', label: 'Deleting…', tone: 'info' });
    expect(researchStatus({ outcome: 'completed', contentState: 'deletion_failed' })).toEqual({ kind: 'cleanup_failed', label: 'Needs a retry', tone: 'danger' });
    expect(researchStatus({ outcome: 'completed', contentState: 'cleanup_unknown' })).toEqual({ kind: 'cleanup_unknown', label: "Can't confirm", tone: 'warning' });
    expect(researchStatus({ outcome: null, contentState: 'deleted' })).toEqual({ kind: 'deleted', label: 'Deleted', tone: 'neutral' });
  });

  it('narrows active details', () => {
    expect(isActiveResearch(active())).toBe(true);
    expect(isActiveResearch(null)).toBe(false);
    expect(isActiveResearch(undefined)).toBe(false);
  });
});

describe('researchReason', () => {
  const usedUp = { ...zero, fetchedSources: 12 };

  it('has no reason while running or when finished', () => {
    expect(researchReason(active({ outcome: null }))).toBeNull();
    expect(researchReason(active({ outcome: 'completed' }))).toBeNull();
  });

  it('offers Keep going when every source was used and the API allows extending', () => {
    const reason = researchReason(active({ outcome: 'budget_exhausted', consumedBudget: usedUp, sourceCount: 12, capabilities: { ...active().capabilities, canExtend: true } }));
    expect(reason).toEqual({
      kind: 'used_all', rowLine: 'used all 12 sources before it was done', heading: 'Aura used all 12 sources before it was done',
      message: 'What it found so far is below, but the answer may be incomplete.', tone: 'warning', keepGoing: true, tryAgain: false, startNew: false,
    });
  });

  it('offers Start new research instead when extending is not allowed', () => {
    const reason = researchReason(active({ outcome: 'budget_exhausted', consumedBudget: usedUp, capabilities: { ...active().capabilities, canExtend: false } }));
    expect(reason).toMatchObject({ kind: 'used_all', keepGoing: false, startNew: true, tryAgain: false });
  });

  it('says "reached its limit" when another limit ran out before the sources', () => {
    const reason = researchReason(active({ outcome: 'budget_exhausted', consumedBudget: { ...zero, fetchedSources: 8 }, capabilities: { ...active().capabilities, canExtend: true } }));
    expect(reason).toMatchObject({ rowLine: 'reached its limit before it was done', heading: 'Aura reached its limit before it was done', keepGoing: true });
  });

  it('does not offer Keep going a second time after an accepted extension', () => {
    const reason = researchReason(active({ outcome: 'budget_exhausted', consumedBudget: usedUp, extensionAccepted: true, capabilities: { ...active().capabilities, canExtend: true } }));
    expect(reason).toEqual({
      kind: 'used_all_again', rowLine: 'used all 12 sources before it was done', heading: 'Aura used all its sources again',
      message: 'You already used Keep going once for this research. Start a new research to dig deeper.', tone: 'warning', keepGoing: false, tryAgain: false, startNew: true,
    });
    expect(researchReason(active({ outcome: 'budget_exhausted', consumedBudget: { ...zero, fetchedSources: 3 }, extensionAccepted: true }))?.rowLine).toBe('reached its limit before it was done');
  });

  it('counts the pages that would not open for a partial report', () => {
    expect(researchReason(active({ outcome: 'partial', sourceCount: 9, consumedBudget: { ...zero, fetchedSources: 9 } }))).toEqual({
      kind: 'partial', rowLine: "part of the question isn't covered", heading: "Part of the question isn't covered",
      message: "Aura read 9 sources but 3 pages it wanted wouldn't open. The partial report is below.", tone: 'warning', keepGoing: false, tryAgain: false, startNew: true,
    });
    expect(researchReason(active({ outcome: 'partial', sourceCount: 1, consumedBudget: { ...zero, fetchedSources: 11 } }))?.message).toBe("Aura read 1 source but 1 page it wanted wouldn't open. The partial report is below.");
    expect(researchReason(active({ outcome: 'partial', sourceCount: 12, consumedBudget: usedUp }))?.message).toBe("Aura read 12 sources but some pages it wanted wouldn't open. The partial report is below.");
  });

  it('explains an interruption and keeps the sources (singular and none)', () => {
    expect(researchReason(active({ outcome: 'interrupted', sourceCount: 1 }))).toMatchObject({
      kind: 'interrupted', heading: 'Aura was interrupted', rowLine: 'Aura was interrupted',
      message: 'It stopped before the research was complete, for example after a restart. The 1 source it read is kept.', tryAgain: true, startNew: true, keepGoing: false,
    });
    expect(researchReason(active({ outcome: 'interrupted', sourceCount: 3 }))?.message).toBe('It stopped before the research was complete, for example after a restart. The 3 sources it read are kept.');
    expect(researchReason(active({ outcome: 'interrupted', sourceCount: 0 }))?.message).toBe('It stopped before the research was complete, for example after a restart. No sources were collected.');
  });

  it('confirms a stop by the user', () => {
    expect(researchReason(active({ outcome: 'canceled', sourceCount: 4 }))).toEqual({
      kind: 'stopped', rowLine: 'stopped by you', heading: 'You stopped this research', message: "The 4 sources Aura read are kept below. There's no full report.",
      tone: 'info', keepGoing: false, tryAgain: false, startNew: true,
    });
    expect(researchReason(active({ outcome: 'canceled', sourceCount: 1 }))?.message).toBe("The 1 source Aura read is kept below. There's no full report.");
    expect(researchReason(active({ outcome: 'canceled', sourceCount: 0 }))?.message).toBe("No sources were collected. There's no full report.");
  });

  it('explains that web research was turned off without offering a retry', () => {
    expect(researchReason(active({ outcome: 'failed', failureClass: 'provider_disabled', sourceCount: 3 }))).toEqual({
      kind: 'web_off', rowLine: 'web research was turned off', heading: 'Web research was turned off',
      message: "Aura stopped because web research is off. The 3 sources it read are kept. You can try again once it's back on.", tone: 'danger', keepGoing: false, tryAgain: false, startNew: false,
    });
    expect(researchReason(active({ outcome: 'failed', failureClass: 'provider_disabled', sourceCount: 0 }))?.message).toBe("Aura stopped because web research is off. No sources were collected. You can try again once it's back on.");
  });

  it('explains an unreachable search service and offers Try again', () => {
    expect(researchReason(active({ outcome: 'failed', failureClass: 'provider_unavailable', sourceCount: 0 }))).toEqual({
      kind: 'search_unreachable', rowLine: "the web search service wasn't reachable", heading: "The web search service wasn't reachable",
      message: 'Aura stopped before it could write a report. No sources were collected.', tone: 'danger', keepGoing: false, tryAgain: true, startNew: true,
    });
    expect(researchReason(active({ outcome: 'failed', failureClass: 'provider_unavailable', sourceCount: 1 }))?.message).toBe('Aura stopped before it could write a report. The 1 source it read is kept below.');
  });

  it('uses the generic reason for other failures', () => {
    for (const failureClass of ['timeout', 'execution_failed', null] as const) {
      expect(researchReason(active({ outcome: 'failed', failureClass, sourceCount: 2 }))).toEqual({
        kind: 'other', rowLine: "Aura couldn't finish", heading: "Aura couldn't finish this research", message: "It stopped after reading 2 sources. The result isn't complete.",
        tone: 'danger', keepGoing: false, tryAgain: true, startNew: true,
      });
    }
  });

  it('labels failure classes in plain words', () => {
    expect(failureReasonLabel(null)).toBeNull();
    expect(failureReasonLabel('provider_disabled')).toBe('Web research turned off');
    expect(failureReasonLabel('provider_unavailable')).toBe('Search provider unavailable');
    expect(failureReasonLabel('timeout')).toBe('Took too long');
    expect(failureReasonLabel('quota_exceeded')).toBe('Usage limit reached');
    expect(failureReasonLabel('authorization_denied')).toBe('Not allowed');
    expect(failureReasonLabel('validation_failed')).toBe("Sources couldn't be checked");
    expect(failureReasonLabel('execution_failed')).toBe('Something went wrong');
  });
});

describe('budget fields', () => {
  it('lists the five fields with board labels', () => {
    expect(BUDGET_FIELDS.map((field) => field.key)).toEqual(['wallTimeSeconds', 'fetchedSources', 'searchRequests', 'browserPages', 'modelCalls']);
    expect(BUDGET_FIELDS[0].label).toBe('Time limit (minutes)');
  });

  it('shows time in minutes and converts typed minutes back to seconds', () => {
    expect(toDisplay('wallTimeSeconds', 300)).toBe(5);
    expect(toDisplay('wallTimeSeconds', 90)).toBe(1.5);
    expect(toDisplay('fetchedSources', 12)).toBe(12);
    expect(fromDisplay('wallTimeSeconds', '2.5')).toBe(150);
    expect(fromDisplay('wallTimeSeconds', 5)).toBe(300);
    expect(fromDisplay('fetchedSources', 3.6)).toBe(4);
    expect(fromDisplay('fetchedSources', '')).toBeNaN();
    expect(fromDisplay('fetchedSources', 'abc')).toBeNaN();
    expect(formatMinutesUsed(180, 300)).toBe('3 of 5 min');
  });

  it('asks for at least 1 (0 for browser pages)', () => {
    expect(budgetError('fetchedSources', 0, 30, 'auto')).toBe('Needs to be at least 1.');
    expect(budgetError('searchRequests', Number.NaN, 30, 'auto')).toBe('Needs to be at least 1.');
    expect(budgetError('wallTimeSeconds', 30, 900, 'auto')).toBe('Needs to be at least 1.');
    expect(budgetError('wallTimeSeconds', 60, 900, 'auto')).toBeUndefined();
    expect(budgetError('browserPages', -1, 5, 'auto')).toBe("Can't be less than 0.");
    expect(budgetError('browserPages', 0, 5, 'auto')).toBeUndefined();
  });

  it('names the depth maximum in the display unit', () => {
    expect(budgetError('fetchedSources', 31, 30, 'deep')).toBe("Can't be more than 30 for Deep.");
    expect(budgetError('wallTimeSeconds', 1200, 900, 'auto')).toBe("Can't be more than 15 for Standard.");
    expect(budgetError('wallTimeSeconds', 120, 90, 'quick')).toBe("Can't be more than 1.5 for Quick.");
    expect(budgetError('fetchedSources', 30, 30, 'deep')).toBeUndefined();
  });

  it('does not allow going below what Keep going already used', () => {
    expect(budgetError('fetchedSources', 10, 30, 'auto', 12)).toBe("Can't be less than the 12 already used.");
    expect(budgetError('wallTimeSeconds', 240, 1800, 'auto', 300)).toBe("Can't be less than the 5 already used.");
    expect(budgetError('fetchedSources', 12, 30, 'auto', 12)).toBeUndefined();
  });

  it('collects every field error', () => {
    expect(budgetErrors({ ...admitted, fetchedSources: 0, modelCalls: 50 }, { ...admitted, modelCalls: 10 }, 'auto')).toEqual({
      fetchedSources: 'Needs to be at least 1.',
      modelCalls: "Can't be more than 10 for Standard.",
    });
    expect(budgetErrors(admitted, admitted, 'auto', admitted)).toEqual({});
  });
});

describe('extensionChoices', () => {
  const start: ResearchBudget = { wallTimeSeconds: 120, fetchedSources: 4, searchRequests: 4, browserPages: 0, modelCalls: 2 };
  const ceiling: ResearchBudget = { wallTimeSeconds: 1200, fetchedSources: 30, searchRequests: 20, browserPages: 5, modelCalls: 10 };

  it('offers +4, +10 and the maximum, with More recommended', () => {
    const choices = extensionChoices(start, ceiling);
    expect(choices.map((choice) => [choice.id, choice.label, choice.description, choice.recommended])).toEqual([
      ['little', 'A little more', '+4 sources · about 2 more minutes', false],
      ['more', 'More', '+10 sources · about 5 more minutes · recommended', true],
      ['max', 'As much as allowed', '+26 sources (up to 30) · about 18 more minutes', false],
    ]);
    expect(choices[0].budget).toEqual({ wallTimeSeconds: 240, fetchedSources: 8, searchRequests: 8, browserPages: 0, modelCalls: 4 });
    expect(choices[1].budget).toEqual({ wallTimeSeconds: 420, fetchedSources: 14, searchRequests: 14, browserPages: 0, modelCalls: 7 });
    expect(choices[2].budget).toEqual(ceiling);
    expect(choices[2].budget).not.toBe(ceiling);
  });

  it('clamps every limit to the maximum and drops choices that reach it', () => {
    const choices = extensionChoices(start, { ...ceiling, fetchedSources: 10, wallTimeSeconds: 200, searchRequests: 6 });
    expect(choices.map((choice) => choice.id)).toEqual(['little', 'max']);
    expect(choices[0].budget).toEqual({ wallTimeSeconds: 200, fetchedSources: 8, searchRequests: 6, browserPages: 0, modelCalls: 4 });
    expect(choices[1]).toMatchObject({ description: '+6 sources (up to 10) · about 1 more minute', recommended: true });
  });

  it('never repeats a source count', () => {
    const choices = extensionChoices(start, { ...ceiling, fetchedSources: 8 });
    expect(choices.map((choice) => choice.id)).toEqual(['max']);
    const counts = extensionChoices(start, ceiling).map((choice) => choice.budget.fetchedSources);
    expect(new Set(counts).size).toBe(counts.length);
  });

  it('offers only more time when the sources are already at the maximum', () => {
    const choices = extensionChoices(start, { ...start, wallTimeSeconds: 720 });
    expect(choices).toHaveLength(1);
    expect(choices[0]).toMatchObject({ id: 'max', description: 'about 10 more minutes', recommended: true });
  });

  it('offers nothing when no limit can grow', () => {
    expect(extensionChoices(start, start)).toEqual([]);
  });
});

describe('parseResearchReport', () => {
  it('reads the backend report format: drops the heading and the question, lifts source tags', () => {
    const text = '# Research report\n\nWhich e-bikes are best?\n\n- Range drops in winter [source:abc]\n- Hub motors are cheaper [source:def] [source:ghi]\n';
    expect(parseResearchReport(text, 'Which e-bikes are best?')).toEqual({
      summary: [],
      findings: [
        { text: 'Range drops in winter', sourceIds: ['abc'] },
        { text: 'Hub motors are cheaper', sourceIds: ['def', 'ghi'] },
      ],
    });
  });

  it('keeps other paragraphs as the summary, joined and without tags', () => {
    const text = '## Summary\r\nA hybrid heat pump is the safest step\r\nfor a 1970s house. [source:s1]\r\n\r\nSecond paragraph.\r\n\r\n1. Numbered finding\r\n* Starred finding [source:s2]\r\n+ Plus finding\r\n- [source:only]';
    expect(parseResearchReport(text)).toEqual({
      summary: ['A hybrid heat pump is the safest step for a 1970s house.', 'Second paragraph.'],
      findings: [
        { text: 'Numbered finding', sourceIds: [] },
        { text: 'Starred finding', sourceIds: ['s2'] },
        { text: 'Plus finding', sourceIds: [] },
      ],
    });
  });

  it('keeps the question paragraph when no question is given and handles empty text', () => {
    expect(parseResearchReport('# Research report\n\nWhich e-bikes?', null).summary).toEqual(['Which e-bikes?']);
    expect(parseResearchReport('')).toEqual({ summary: [], findings: [] });
  });

  it('parses repeated calls the same way (no shared regex state)', () => {
    const text = '- One [source:a]\n- Two [source:b]';
    expect(parseResearchReport(text)).toEqual(parseResearchReport(text));
  });
});

describe('deletion views', () => {
  it('describes each cleanup state with its action', () => {
    const base = { id: 'research-1', version: 3 };
    expect(deletionView({ ...base, contentState: 'deletion_pending' })).toMatchObject({ heading: 'Deleting this research', tone: 'info', action: null });
    expect(deletionView({ ...base, contentState: 'deletion_failed' })).toMatchObject({ heading: "Deleting didn't finish", tone: 'danger', action: { kind: 'retry_cleanup', label: 'Finish deleting' } });
    expect(deletionView({ ...base, contentState: 'cleanup_unknown' })).toMatchObject({ heading: "Aura can't confirm the delete finished", tone: 'warning', action: { kind: 'reconcile_cleanup', label: 'Check again' } });
    expect(deletionView({ ...base, contentState: 'deleted' })).toMatchObject({ heading: 'Research deleted', rowLine: 'Deleted', action: null });
    expect(deletionView({ ...base, contentState: 'deleted' }).supportReference).toBe(researchSupportReference('research-1', 3));
  });

  it('derives a stable support reference per id and version', () => {
    expect(researchSupportReference('research-1', 3)).toMatch(/^RS-[0-9a-f]{8}$/);
    expect(researchSupportReference('research-1', 3)).toBe(researchSupportReference('research-1', 3));
    expect(researchSupportReference('research-1', 4)).not.toBe(researchSupportReference('research-1', 3));
  });
});

describe('text and dates', () => {
  // Local time, so the expectations hold in any time zone. Thursday 26 Nov 2026, 15:00.
  const now = new Date(2026, 10, 26, 15, 0, 0);
  const at = (...parts: [number, number, number, number, number, number?]) => new Date(parts[0], parts[1], parts[2], parts[3], parts[4], parts[5] ?? 0).toISOString();

  it('pluralises and reads hosts', () => {
    expect(plural(1, 'source')).toBe('1 source');
    expect(plural(0, 'source')).toBe('0 sources');
    expect(plural(2, 'search', 'searches')).toBe('2 searches');
    expect(hostOf('https://www.adac.de/test')).toBe('adac.de');
    expect(hostOf('https://consumertest.example/a')).toBe('consumertest.example');
    expect(hostOf('not a url')).toBe('');
  });

  it('formats a day as today, this year or with the year', () => {
    expect(formatDay(at(2026, 10, 26, 11, 20), now)).toBe('today 11:20');
    expect(formatDay(at(2026, 10, 23, 9, 0), now)).toBe('Monday 23 Nov');
    expect(formatDay(at(2025, 10, 20, 9, 0), now)).toBe('Thursday 20 Nov 2025');
    expect(formatDay(null, now)).toBe('');
    expect(formatDay('not a date', now)).toBe('');
  });

  it('adds the time for other days', () => {
    expect(formatDayTime(at(2026, 10, 26, 9, 5), now)).toBe('today 09:05');
    expect(formatDayTime(at(2026, 10, 20, 16, 42), now)).toBe('Friday 20 Nov 16:42');
    expect(formatDayTime(undefined, now)).toBe('');
  });

  it('formats relative times and falls back to the day after a day', () => {
    expect(formatAgo(at(2026, 10, 26, 14, 59, 50), now)).toBe('a few seconds ago');
    expect(formatAgo(at(2026, 10, 26, 15, 5), now)).toBe('a few seconds ago');
    expect(formatAgo(at(2026, 10, 26, 14, 59, 10), now)).toBe('1 minute ago');
    expect(formatAgo(at(2026, 10, 26, 14, 57), now)).toBe('3 minutes ago');
    expect(formatAgo(at(2026, 10, 26, 13, 0), now)).toBe('2 hours ago');
    expect(formatAgo(at(2026, 10, 25, 9, 0), now)).toBe('Wednesday 25 Nov');
    expect(formatAgo('', now)).toBe('');
  });
});

describe('browser-boundary safety', () => {
  it('accepts public https source links only', () => {
    expect(safeResearchUrl('https://example.com/a')).toBe('https://example.com/a');
    expect(safeResearchUrl('https://example.com:443/a')).toBe('https://example.com/a');
    expect(safeResearchUrl('https://8.8.8.8/')).toBe('https://8.8.8.8/');
    expect(safeResearchUrl('https://[2606:4700::1111]/')).toBe('https://[2606:4700::1111]/');
    for (const unsafe of [
      'http://example.com/a', 'https://example.com/a?b=1', 'https://example.com/a#x', 'https://example.com:8443/a', 'https://user:pass@example.com/',
      'https://localhost/', 'https://app.localhost/', 'https://printer.local/', 'https://10.0.0.1/', 'https://127.0.0.1/', 'https://169.254.169.254/', 'https://172.16.0.1/',
      'https://192.168.1.1/', 'https://100.64.0.1/', 'https://224.0.0.1/', 'https://[::1]/', 'https://[fe80::1]/', 'https://[fc00::1]/', 'https://[2001:db8::1]/', 'https://[::ffff:10.0.0.1]/',
      'javascript:alert(1)', `https://example.com/${'a'.repeat(2048)}`, '',
    ]) {
      expect(safeResearchUrl(unsafe), unsafe).toBeNull();
    }
    expect(safeResearchUrl(42)).toBeNull();
    expect(safeResearchUrl(null)).toBeNull();
  });

  it('allows a query on typed starting links but nothing private', () => {
    expect(isAllowedSeedUrl('https://example.com/a?b=1')).toBe(true);
    expect(isAllowedSeedUrl('http://example.com/')).toBe(false);
    expect(isAllowedSeedUrl('https://localhost/')).toBe(false);
    expect(isAllowedSeedUrl('https://192.168.0.10/')).toBe(false);
    expect(isAllowedSeedUrl('https://a:b@example.com/')).toBe(false);
    expect(isAllowedSeedUrl('not a url')).toBe(false);
  });

  it('accepts only opaque UUIDs as ids', () => {
    expect(isSafeResearchOpaqueUuid('33333333-3333-4333-8333-333333333333')).toBe(true);
    expect(isSafeResearchOpaqueUuid('ABCDEF01-3333-4333-8333-333333333333')).toBe(true);
    expect(isSafeResearchOpaqueUuid('../artifacts')).toBe(false);
    expect(isSafeResearchOpaqueUuid('33333333-3333-4333-8333-33333333333')).toBe(false);
    expect(isSafeResearchOpaqueUuid(undefined)).toBe(false);
  });

  it('validates retrieval timestamps strictly', () => {
    expect(isValidResearchRetrievedAt('2026-11-26T10:00:00Z')).toBe(true);
    expect(isValidResearchRetrievedAt('2026-11-26T10:00:00.123+01:00')).toBe(true);
    expect(isValidResearchRetrievedAt('2026-02-30T00:00:00Z')).toBe(false);
    expect(isValidResearchRetrievedAt('2026-11-26T24:00:00Z')).toBe(false);
    expect(isValidResearchRetrievedAt('2026-11-26')).toBe(false);
  });
});
