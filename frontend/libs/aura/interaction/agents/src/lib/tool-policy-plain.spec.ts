import { describe, expect, it } from 'vitest';
import type { AgentToolPolicy, ToolDescriptorSummary, ToolGrant } from '@aura/aura-api-client';
import { grantKeys, keysToGrants, limitsInWords, limitsShort, onlyReads, plainTool, plainToolWording, policySummary, sameKeys, savedMessage, technicalToolText, UNKNOWN_TOOL_DESCRIPTION, versionDate } from './tool-policy-plain';

const tool = (id: string, patch: Partial<ToolDescriptorSummary> = {}): ToolDescriptorSummary => ({
  id, version: 1, displayName: `${id} tool`, description: `${id} description`, classification: 'read', permissionScope: 'x:read', confirmation: 'never',
  timeoutMs: 30_000, retryLimit: 0, idempotency: 'read_only', sensitivity: 'private', observableComponent: 'c', ...patch,
});
const policy = (grants: ReadonlyArray<ToolGrant>, patch: Partial<AgentToolPolicy> = {}): AgentToolPolicy => ({
  id: 'tp', agentProfileId: 'a', revision: 1, grants, maxCallsPerRun: 1, timeoutMs: 30_000, retryLimit: 0, createdAt: '2026-11-20T10:00:00Z', ...patch,
});
const MEMORY = { toolId: 'memory.search', toolVersion: 1 };
const FILES = { toolId: 'document.search', toolVersion: 1 };
const CATALOG = [tool('memory.search'), tool('document.search'), tool('calendar.read', { displayName: 'Read calendar' })];

describe('tool-policy-plain', () => {
  it('maps known tools to plain names and keeps others as registered', () => {
    expect(plainTool(CATALOG[0]).name).toBe('Search your memory');
    expect(plainTool(CATALOG[1]).name).toBe('Search your files');
    // Unknown tools keep their registry name but never show the registry's technical description.
    expect(plainTool(CATALOG[2])).toMatchObject({ name: 'Read calendar', description: UNKNOWN_TOOL_DESCRIPTION, key: 'calendar.read:1' });
  });

  it('gives every tool Core registers plain wording, with the registry text only in technicalToolText', () => {
    const registered = [
      ['web.research', 'Admit bounded owner-private web research for background execution.'],
      ['reminder.create', 'Create an owner-scoped one-shot reminder after confirmation.'],
      ['reminder.series.create', 'Create an owner-scoped recurring reminder after confirmation.'],
      ['reminder.list', 'List up to ten owner-authorized reminders and recurring series.'],
      ['reminder.inspect', 'Inspect one uniquely resolved owner-authorized reminder or series.'],
      ['reminder.reschedule', 'Reschedule one uniquely resolved owner reminder after confirmation.'],
      ['reminder.series.update', 'Update one uniquely resolved reminder series after confirmation.'],
      ['reminder.series.pause', 'Pause one uniquely resolved reminder series after confirmation.'],
      ['reminder.series.resume', 'Resume one uniquely resolved reminder series after confirmation.'],
      ['reminder.cancel', 'Cancel an explicitly scoped reminder occurrence or series after confirmation.'],
    ] as const;
    for (const [id, description] of registered) {
      const plain = plainTool(tool(id, { description, permissionScope: 'owner' }));
      expect(plainToolWording(id)).not.toBeNull();
      expect(plain.description).not.toMatch(/owner|scoped|bounded|admit|one-shot|uniquely/i);
      expect(plain.name).not.toBe(`${id} tool`);
      expect(technicalToolText(tool(id, { description }))).toContain(description);
    }
    expect(plainTool(tool('web.research')).name).toBe('Research the web');
    expect(plainTool(tool('reminder.create')).description).toBe('Sets a one-time reminder for you. Asks you first.');
  });

  it('summarises what was on', () => {
    expect(policySummary(policy([]), CATALOG)).toBe('Nothing turned on');
    expect(policySummary(policy([FILES]), CATALOG)).toBe('Files only');
    expect(policySummary(policy([MEMORY, FILES]), CATALOG)).toBe('Memory and files');
    expect(policySummary(policy([MEMORY, FILES, { toolId: 'calendar.read', toolVersion: 1 }]), CATALOG)).toBe('Memory, files and Read calendar');
  });

  it('writes the saved toast', () => {
    expect(savedMessage('Home helper', [MEMORY, FILES], CATALOG)).toBe('Saved. Home helper can search your memory and files.');
    expect(savedMessage('Home helper', [FILES], CATALOG)).toBe('Saved. Home helper can search your files.');
    expect(savedMessage('Home helper', [], CATALOG)).toBe("Saved. Home helper won't use anything extra.");
    expect(savedMessage('Home helper', [{ toolId: 'calendar.read', toolVersion: 1 }], CATALOG)).toBe('Saved.');
  });

  it('puts limits in words', () => {
    expect(limitsInWords(policy([MEMORY]), CATALOG)).toEqual([
      { label: 'Uses per answer', value: 'Once each' },
      { label: 'Time limit', value: '30 seconds per search' },
      { label: 'Retries', value: 'None' },
      { label: 'Asks you first', value: 'Never needed: it only reads' },
      { label: 'Set by', value: "Aura (can't be raised here)" },
    ]);
    expect(limitsInWords(null, CATALOG)[0].value).toBe('Not set yet');
    expect(limitsInWords(policy([MEMORY], { maxCallsPerRun: 3, retryLimit: 2 }), [tool('x', { confirmation: 'always', classification: 'mutation' })]).map((row) => row.value))
      .toEqual(['Up to 3 times each', '30 seconds per search', 'Up to 2', 'Yes, before some actions', "Aura (can't be raised here)"]);
    expect(limitsShort(policy([MEMORY]))).toBe('Once per answer, 30 seconds');
    expect(limitsShort(policy([], { maxCallsPerRun: 0 }))).toBe('Not used');
  });

  it('formats version dates relative to today', () => {
    const now = new Date('2026-11-26T12:00:00');
    expect(versionDate('2026-11-26T08:00:00', now)).toBe('Today');
    expect(versionDate('2026-11-20T08:00:00', now)).toBe('20 Nov');
    expect(versionDate('2025-10-03T08:00:00', now)).toBe('3 Oct 2025');
    expect(versionDate('not a date', now)).toBe('Date not known');
  });

  it('round-trips grant keys and compares sets', () => {
    const keys = grantKeys(policy([MEMORY, FILES]));
    expect([...keys]).toEqual(['memory.search:1', 'document.search:1']);
    expect(keysToGrants(keys)).toEqual([MEMORY, FILES]);
    expect(sameKeys(keys, new Set(['document.search:1', 'memory.search:1']))).toBe(true);
    expect(sameKeys(keys, new Set(['memory.search:1']))).toBe(false);
    expect(onlyReads(CATALOG)).toBe(true);
    expect(onlyReads([])).toBe(false);
  });
});
