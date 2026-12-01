import { describe, expect, it } from 'vitest';
import { RUN_A, RUN_B, comparisonFixture, runFixture } from './compare-fixtures';
import {
  alignmentWord,
  barPercent,
  compareHeadline,
  compareNotices,
  filterRunOptions,
  integrityWords,
  markerState,
  markerValue,
  measurementDifference,
  partRows,
  partialReasonWords,
  pickError,
  runOption,
  signedDuration,
  stateWord,
  stepRows,
  summaryRows,
  unknownRunOption,
  versionRows,
} from './compare-view';

describe('compare view: picking runs', () => {
  it('builds plain option labels and searches title, status and id', () => {
    const now = Date.parse('2026-11-26T12:00:00.000Z');
    const options = [runFixture(RUN_A, 'succeeded', 8_800), runFixture(RUN_B, 'failed', 30_600, ['aura.integrations.calendar_sync'])].map((run) => runOption(run, now));
    expect(options[0].title).toBe('Replies');
    expect(options[1].title).toBe('Calendar sync');
    expect(options[1].meta).toContain('Failed');
    expect(options[1].meta).toContain('30.6 s');
    expect(filterRunOptions(options, 'calendar failed').map((o) => o.runId)).toEqual([RUN_B]);
    expect(filterRunOptions(options, RUN_A.slice(-6)).map((o) => o.runId)).toEqual([RUN_A]);
    expect(filterRunOptions(options, '')).toHaveLength(2);
    expect(filterRunOptions(options, 'zigbee')).toHaveLength(0);
  });

  it('keeps a linked run that is not in the list', () => {
    expect(unknownRunOption(RUN_A).title).toBe('Run 00000000…');
  });

  it('validates both picks and the same run', () => {
    expect(pickError('', RUN_B)).toBe('missing');
    expect(pickError(RUN_A, RUN_A)).toBe('same');
    expect(pickError(RUN_A, RUN_B)).toBeNull();
  });
});

describe('compare view: notices', () => {
  it('maps every comparison state to plain wording, stacking partial last', () => {
    expect(compareNotices('rejected', false, false)[0].title).toBe('The comparison was refused.');
    expect(compareNotices('malformed', false, false)[0].retry).toBe(true);
    expect(compareNotices('service_down', false, false)[0].title).toBe('Comparison is unavailable right now.');
    expect(compareNotices('error', false, false)[0].tone).toBe('danger');
    expect(compareNotices('unavailable', false, false)[0].title).toBe("Comparison isn't possible for these runs.");
    expect(compareNotices('unavailable', true, false)).toHaveLength(0);
    expect(compareNotices('disconnected', true, false)[0].title).toBe('Live updates are off.');
    expect(compareNotices('refreshing', true, false)[0].message).toBe('The previous result stays visible.');
    const stale = compareNotices('stale', true, true);
    expect(stale.map((n) => n.title)).toEqual(['Showing the last comparison.', 'Partly compared.']);
    expect(compareNotices('ready', true, false)).toHaveLength(0);
    expect(compareNotices('idle', false, false)).toHaveLength(0);
  });
});

describe('compare view: result', () => {
  const result = comparisonFixture();

  it('writes the headline sentence first', () => {
    const lines = compareHeadline(result);
    expect(lines[0]).toBe('B was 21.8 s slower and failed.');
    expect(lines[1]).toBe('Almost all of the difference is in writing the answer.');
  });

  it('builds the summary with B minus A', () => {
    const rows = summaryRows(result);
    expect(rows.find((r) => r.label === 'Status')?.difference).toBe('Different');
    expect(rows.find((r) => r.label === 'Took')?.difference).toBe('+21.8 s slower');
    expect(rows.find((r) => r.label === 'Started')?.difference).toBe('44 min later');
    expect(rows.find((r) => r.label === 'Model')?.difference).toBe('Same');
  });

  it('never treats a missing version as the same', () => {
    const rows = versionRows(result);
    const tools = rows.find((r) => r.key === 'policy_revision');
    expect(tools?.label).toBe('Tool rules');
    expect(tools?.a).toBe('Not kept');
    expect(tools?.difference).toBe('Not recorded');
    expect(markerState({ availability: 'unavailable', value: null }, { availability: 'available', value: 'x' })).toBe('unavailable');
    expect(stateWord('unavailable')).toBe("Can't tell");
    expect(markerValue({ availability: 'unavailable', value: null })).toBe('Not available');
  });

  it('names steps plainly and keeps the raw name', () => {
    const rows = stepRows(result.trace.alignedSpans);
    expect(rows[0].name).toBe('Whole answer');
    expect(rows[2].name).toBe('Writing the answer');
    expect(rows[2].rawName).toBe('aura.model_gateway / generation');
    expect(rows[2].difference).toBe('+21.9 s');
    expect(rows[2].note).toContain('failed in B');
    expect(rows[3].note).toBe('Only in A');
    expect(rows[3].b).toBe('–');
  });

  it('shows part measurements with signed differences', () => {
    const rows = partRows(result);
    expect(rows[0].name).toBe('Model gateway');
    expect(rows[0].matched).toBe('Matched');
    expect(rows[0].difference).toContain('Duration +21.9 s');
    expect(rows[0].difference).toContain('Output words −412');
    expect(rows[1].b).toBe('Not in this run');
    expect(measurementDifference({ name: 'x', unit: 'count', state: 'missing', left: { availability: 'missing', value: null }, right: { availability: 'available', value: 0 }, absoluteDelta: null })).toBe("X: can't tell");
  });

  it('keeps zero distinct from missing and labels integrity and reasons', () => {
    expect(signedDuration(0, 0)).toBe('same');
    expect(signedDuration(null, 0)).toBeNull();
    expect(barPercent(0, 100)).toBe(1);
    expect(barPercent(null, 100)).toBe(0);
    expect(alignmentWord('right_only')).toBe('Only in B');
    expect(alignmentWord('incompatible')).toBe("Can't be matched");
    expect(integrityWords(['missing_parent', 'missing_parent'])).toBe('a step without its parent');
    expect(integrityWords([])).toBe('nothing recorded');
    expect(partialReasonWords(['span_limit', 'late_data'])).toBe('too many steps, some data arrived late');
  });
});
