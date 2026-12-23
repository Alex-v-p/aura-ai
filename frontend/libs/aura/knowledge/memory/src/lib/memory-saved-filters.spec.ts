import { describe, expect, it } from 'vitest';
import {
  defaultSavedFilters, hasSavedFilters, memoryStatusLabel, memoryStatusPill, memoryToastText, memoryUpdatedLabel, moreFiltersCount,
  moreFiltersSummary, savedFiltersFromQuery, savedListQuery, savedQueryChanged,
} from './memory-saved-filters';

const convertToParamMap = (values: Record<string, string>) => ({ get: (key: string): string | null => values[key] ?? null });

describe('memory saved filters', () => {
  it('opens on Active and reads status and search from the URL', () => {
    expect(defaultSavedFilters()).toEqual({ scopeType: 'all', status: 'active' });
    expect(savedFiltersFromQuery({ scopeType: 'all' }, convertToParamMap({}))).toMatchObject({ status: 'active', q: undefined });
    expect(savedFiltersFromQuery({ scopeType: 'all' }, convertToParamMap({ status: 'all', q: 'train' }))).toMatchObject({ status: undefined, q: 'train' });
    expect(savedFiltersFromQuery({}, convertToParamMap({ status: 'dormant' })).status).toBe('dormant');
    expect(savedFiltersFromQuery({}, convertToParamMap({ status: 'nonsense' })).status).toBe('active');
    expect(savedFiltersFromQuery({}, convertToParamMap({ q: 'x'.repeat(300) })).q).toHaveLength(200);
  });

  it('keeps only search and a non-default status in the list URL', () => {
    expect(savedListQuery({ status: 'active' })).toEqual({});
    expect(savedListQuery({})).toEqual({ status: 'all' });
    expect(savedListQuery({ q: 'train', status: 'disabled', kind: 'semantic' })).toEqual({ q: 'train', status: 'disabled' });
  });

  it('keeps the Pinned filter in the URL as pinned=1', () => {
    expect(savedListQuery({ status: 'active', pinned: true })).toEqual({ pinned: '1' });
    expect(savedListQuery({ status: 'active', pinned: false })).toEqual({});
    expect(savedFiltersFromQuery({ scopeType: 'all' }, convertToParamMap({ pinned: '1' })).pinned).toBe(true);
    expect(savedFiltersFromQuery({ scopeType: 'all', pinned: true }, convertToParamMap({})).pinned).toBeUndefined();
    expect(savedFiltersFromQuery({}, convertToParamMap({ pinned: 'true' })).pinned).toBeUndefined();
    expect(savedFiltersFromQuery({}, convertToParamMap({ pinned: '0' })).pinned).toBeUndefined();
    expect('pinned' in defaultSavedFilters()).toBe(false);
    expect(hasSavedFilters({ ...defaultSavedFilters(), pinned: true })).toBe(true);
    expect(moreFiltersCount({ ...defaultSavedFilters(), pinned: true })).toBe(0);
  });

  it('notices when search, status or Pinned changed in the URL', () => {
    const base = { scopeType: 'all' as const, status: 'active' as const };
    expect(savedQueryChanged(base, { ...base, kind: 'preference' })).toBe(false);
    expect(savedQueryChanged({ ...base, q: undefined }, { ...base, q: '' })).toBe(false);
    expect(savedQueryChanged({ ...base, pinned: undefined }, { ...base, pinned: false })).toBe(false);
    expect(savedQueryChanged(base, { ...base, q: 'train' })).toBe(true);
    expect(savedQueryChanged(base, { ...base, status: 'dormant' })).toBe(true);
    expect(savedQueryChanged(base, { ...base, pinned: true })).toBe(true);
  });

  it('names statuses in plain words', () => {
    expect(memoryStatusLabel({ status: 'dormant' })).toBe('Not used lately');
    expect(memoryStatusLabel({})).toBe('All');
    expect(memoryStatusLabel({ status: 'superseded' })).toBe('Replaced');
    expect(memoryStatusPill('active')).toBeNull();
    expect(memoryStatusPill('disabled')).toBe('Turned off');
    expect(memoryStatusPill('disputed')).toBe('Contradicted');
  });

  it('counts More filters once per control and summarises them', () => {
    const filters = { scopeType: 'agent' as const, agentProfileId: 'home', provenanceType: 'conversation_message' as const, createdFrom: '2026-10-01', status: 'active' as const };
    expect(moreFiltersCount(filters)).toBe(3);
    expect(moreFiltersCount({ createdFrom: '2026-10-01', createdTo: '2026-10-05' })).toBe(1);
    expect(moreFiltersCount({ scopeType: 'all', status: 'active' })).toBe(0);
    expect(moreFiltersSummary(filters, (id) => (id === 'home' ? 'Home helper' : null))).toBe('Home helper · From chats · Saved after 1 Oct');
    expect(moreFiltersSummary({ scopeType: 'user', confidenceMin: 0.6, includeHistorical: true }, () => null)).toBe('All my assistants · At least 60% sure · With replaced and contradicted');
  });

  it('treats search, a non-Active status or More filters as filtered', () => {
    expect(hasSavedFilters(defaultSavedFilters())).toBe(false);
    expect(hasSavedFilters({ ...defaultSavedFilters(), q: 'train' })).toBe(true);
    expect(hasSavedFilters({ scopeType: 'all' })).toBe(true);
    expect(hasSavedFilters({ ...defaultSavedFilters(), kind: 'preference' })).toBe(true);
  });

  it('labels updates relative to now', () => {
    const now = new Date(2026, 10, 26, 12, 0, 0);
    expect(memoryUpdatedLabel(new Date(2026, 10, 26, 11, 59, 30).toISOString(), now)).toBe('just now');
    expect(memoryUpdatedLabel(new Date(2026, 10, 26, 8).toISOString(), now)).toBe('Today');
    expect(memoryUpdatedLabel(new Date(2026, 10, 25, 8).toISOString(), now)).toBe('Yesterday');
    expect(memoryUpdatedLabel(new Date(2026, 10, 23, 8).toISOString(), now)).toBe('3 days ago');
    expect(memoryUpdatedLabel(new Date(2026, 10, 12, 8).toISOString(), now)).toBe('12 Nov');
    expect(memoryUpdatedLabel(new Date(2025, 10, 12, 8).toISOString(), now)).toBe('12 Nov 2025');
    expect(memoryUpdatedLabel('not a date', now)).toBe('Unknown date');
  });

  it('shortens text for toasts', () => {
    expect(memoryToastText('Prefers trains over short flights when travelling in Europe')).toBe('Prefers trains over short flights when…');
    expect(memoryToastText('  Short   text ')).toBe('Short text');
  });
});
