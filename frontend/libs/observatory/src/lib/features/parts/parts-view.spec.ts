import { describe, expect, it } from 'vitest';
import { partName, partWithVersion } from './part-names';
import { PARTS, componentHealthFixture, health, part, topologyFixture } from './parts-fixtures';
import {
  connectionRows,
  defaultVersion,
  filterParts,
  healthWord,
  partKpis,
  trendBars,
  trendSentence,
  usageLine,
  usedByCards,
  usesCards,
  versionChoices,
} from './parts-view';

describe('part names', () => {
  it('works out plain names from the component ID', () => {
    expect(partName('aura.integrations.calendar_sync')).toBe('Calendar sync');
    expect(partName('aura.core.api')).toBe('Core API');
    expect(partName('aura.automation.workflow_step.agent_run')).toBe('Workflow step agent run');
    expect(partName('')).toBe('Unknown part');
    expect(partWithVersion('aura.settings.settings_store', '1.1.0')).toBe('Settings store · version 1.1.0');
    expect(partWithVersion('aura.secrets.secret_vault', null)).toBe('Secret vault · any version');
  });
});

describe('parts view', () => {
  it('labels health without colour only', () => {
    expect(healthWord({ errorRate: null }).word).toBe('No recent activity');
    expect(healthWord({ errorRate: 0.12 })).toEqual({ word: 'Having trouble', tone: 'danger' });
    expect(healthWord({ errorRate: 0.1 }).word).toBe('Working well');
  });

  it('writes the usage line', () => {
    expect(usageLine(health(318, 0.12))).toBe('318 uses · 12% failed · slow end 3.10 s');
    expect(usageLine(health(0, null, null))).toBe('No uses recorded recently');
  });

  it('counts the health summary, including stale', () => {
    const kpis = partKpis(PARTS, false);
    expect(kpis.map((k) => [k.label, k.count])).toEqual([
      ['All parts', 4],
      ['Working well', 1],
      ['Having trouble', 2],
      ['No recent activity', 1],
      ['No description', 1],
      ['Out of date', 0],
    ]);
    expect(partKpis(PARTS, true).at(-1)?.count).toBe(4);
  });

  it('lists trouble first and filters by search and description state', () => {
    expect(filterParts(PARTS, '', 'all').map((p) => p.componentId)).toEqual([
      'aura.tools.web_reader',
      'aura.integrations.calendar_sync',
      'aura.memory.extraction',
      'aura.chat.replies',
    ]);
    expect(filterParts(PARTS, 'calendar', 'all')).toHaveLength(1);
    expect(filterParts(PARTS, '5.0.1', 'all').map((p) => p.componentId)).toEqual(['aura.chat.replies']);
    expect(filterParts(PARTS, '', 'missing').map((p) => p.componentId)).toEqual(['aura.tools.web_reader']);
    expect(filterParts(PARTS, '', 'observed_only')).toHaveLength(1);
    expect(filterParts(PARTS, '', 'declared')).toHaveLength(3);
    expect(filterParts(PARTS, 'zigbee', 'all')).toHaveLength(0);
  });

  it('picks the running version first', () => {
    const item = part('aura.x.y', 'declared', ['1.3.2', '1.4.0'], health(1, 0), ['1.4.0']);
    expect(defaultVersion(item)).toBe('1.4.0');
    expect(versionChoices(item)).toEqual(['1.4.0', '1.3.2']);
  });

  it('builds the outcome trend', () => {
    const bars = trendBars(componentHealthFixture().points);
    expect(bars).toHaveLength(5);
    expect(bars[3].percent).toBe(100);
    expect(trendSentence(bars)).toContain('41 uses');
    expect(trendSentence([])).toBe('No uses recorded in this period.');
  });

  it('builds Uses and Used by cards and the connections table', () => {
    const topology = topologyFixture();
    const uses = usesCards(topology);
    expect(uses.map((c) => `${c.name} · ${c.versionText}`)).toEqual([
      'Google calendar · version 2.0.1',
      'Settings store · version 1.1.0',
      'Secret vault · any version',
    ]);
    expect(uses[0].link).toEqual(['/more/parts', 'aura.integrations.google_calendar', '2.0.1']);
    expect(uses[2].link).toBeNull();
    expect(uses[2].health.word).toBe('No data');
    const usedBy = usedByCards(topology);
    expect(usedBy.map((c) => c.name)).toEqual(['Briefing builder']);
    const rows = connectionRows(topology);
    expect(rows[2].to).toBe('Secret vault, any version');
    expect(rows[2].kind).toBe('Service');
    expect(rows[2].link).toBe('Version not found');
    expect(rows[0].status).toBe('Working well · 1% failed');
  });
});
