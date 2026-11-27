import { describe, expect, it } from 'vitest';
import {
  EMPTY_DRAFT, activeFilterCount, componentOptionGroups, deploymentCellLabel, draftFromFilters, filterSummary, filtersFromDraft, filtersFromQuery, filtersToQuery,
} from './all-runs-filters';

const deployment = { deploymentId: 'dep-24', gitCommit: 'abc', environment: 'local', hostId: 'Home server', serviceRoles: ['api' as const], firstSeenAt: '2026-11-24T10:00:00Z', lastSeenAt: '2026-11-26T10:00:00Z' };

describe('All runs filters', () => {
  it('turns the draft into trimmed filters with local times converted to UTC', () => {
    const result = filtersFromDraft({ ...EMPTY_DRAFT, status: 'failed', component: ' aura.research.search ', from: '2026-11-24T00:00' });
    expect(result).toEqual({ ok: true, filters: { status: 'failed', component: 'aura.research.search', from: new Date(2026, 10, 24).toISOString() } });
    expect(filtersFromDraft(EMPTY_DRAFT)).toEqual({ ok: true, filters: {} });
  });

  it('rejects a To before From without reloading', () => {
    expect(filtersFromDraft({ ...EMPTY_DRAFT, from: '2026-11-24T10:00', to: '2026-11-24T09:00' }))
      .toEqual({ ok: false, field: 'to', message: '"To" must be after "From".' });
  });

  it('round-trips applied filters into the panel', () => {
    const from = new Date(2026, 10, 24, 8, 30).toISOString();
    expect(draftFromFilters({ model: 'qwen3:8b', from })).toEqual({ ...EMPTY_DRAFT, model: 'qwen3:8b', from: '2026-11-24T08:30' });
  });

  it('summarises the active filters in plain words', () => {
    expect(filterSummary({})).toBe('No filters on');
    expect(filterSummary({ status: 'failed', component: 'aura.runtime.model_inference' })).toBe('2 filters on: Failed · Chat answers · Model inference');
    expect(filterSummary({ deployment: 'dep-24' }, [deployment])).toBe('1 filter on: 24 Nov update');
    expect(activeFilterCount({ status: 'failed', model: 'm', from: 'x' })).toBe(3);
  });

  it('keeps filters in the URL and ignores bad values', () => {
    expect(filtersFromQuery({ status: 'failed', from: '2026-11-01T00:00:00Z', to: null })).toEqual({ status: 'failed', from: '2026-11-01T00:00:00.000Z' });
    expect(filtersFromQuery({ status: 'exploded', from: 'soon', model: ' ' })).toEqual({});
    const filters = { status: 'failed' as const, component: 'aura.research.search', model: 'qwen3:8b', deployment: 'dep-24', from: '2026-11-01T00:00:00.000Z' };
    const query = filtersToQuery(filters);
    expect(query).toEqual({ ...filters, to: null });
    expect(filtersFromQuery(query)).toEqual(filters);
  });

  it('groups known components by part and filters them by search', () => {
    const ids = ['aura.research.search', 'aura.runtime.model_inference', 'aura.research.static_fetch'];
    expect(componentOptionGroups(ids).map((group) => [group.label, group.options.map((option) => option.label)]))
      .toEqual([['Chat answers', ['Model inference']], ['Research', ['Search', 'Static fetch']]]);
    expect(componentOptionGroups(ids, 'static').flatMap((group) => group.options.map((option) => option.id))).toEqual(['aura.research.static_fetch']);
    expect(componentOptionGroups(ids, '', true)[0].options[0].label).toBe('Model inference (aura.runtime.model_inference)');
  });

  it('shows a deployment by when it arrived, falling back to its id', () => {
    expect(deploymentCellLabel('dep-24', [deployment])).toBe('24 Nov update');
    expect(deploymentCellLabel('dep-x', [deployment])).toBe('dep-x');
  });
});
