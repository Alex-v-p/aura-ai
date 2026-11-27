import { describe, expect, it } from 'vitest';
import { COMMAND_ACTIONS, filterActions, highlightParts } from './command-actions';

describe('COMMAND_ACTIONS', () => {
  it('has a "Go to" entry for every page', () => {
    const pages = COMMAND_ACTIONS.filter((entry) => entry.section === 'go').map((entry) => [entry.label, entry.route, entry.queryParams ?? null]);
    expect(pages).toEqual([
      ['Today', '/today', null], ['Chats', '/conversation', { view: 'all' }],
      ['Files', '/documents', null], ['Research', '/research', null], ['Made by Aura', '/artifacts', null],
      ['Reminders', '/reminders', null], ['Briefings', '/briefings', null], ['Workflows', '/workflows', null],
      ['Assistants', '/agents', null], ['Personalities', '/personas', null], ['Memory', '/memory', null],
      ['Needs you', '/approvals', null], ['Updates', '/notifications', null], ['Tasks', '/tasks', null],
      ['Settings', '/settings', null], ['Connections', '/integrations', null], ['Advanced settings', '/settings/advanced', null],
    ]);
  });

  it('has the quick actions, with New reminder opening the composer', () => {
    const actions = COMMAND_ACTIONS.filter((entry) => entry.section === 'action');
    expect(actions.map((entry) => entry.label)).toEqual(['New chat', 'New reminder', 'Upload a file']);
    expect(actions.find((entry) => entry.label === 'New chat')?.run).toBe('new-chat');
    expect(actions.find((entry) => entry.label === 'New reminder')?.queryParams).toEqual({ new: '1' });
  });

  it('lists each entry once', () => {
    const labels = COMMAND_ACTIONS.map((entry) => entry.label);
    expect(new Set(labels).size).toBe(labels.length);
  });

  it('uses unique ids', () => {
    const ids = COMMAND_ACTIONS.map((entry) => entry.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('filterActions', () => {
  it('returns everything in order for an empty query', () => {
    expect(filterActions('  ')).toEqual([...COMMAND_ACTIONS]);
  });

  it('matches labels and keywords, ignoring case', () => {
    expect(filterActions('REMIND').map((entry) => entry.label)).toEqual(['Reminders', 'New reminder']);
    expect(filterActions('approvals').map((entry) => entry.label)).toContain('Needs you');
  });

  it('puts labels that start with the query first', () => {
    expect(filterActions('set')[0].label).toBe('Settings');
  });

  it('needs every word to match', () => {
    expect(filterActions('advanced settings').map((entry) => entry.label)).toEqual(['Advanced settings']);
    expect(filterActions('zzz')).toEqual([]);
  });
});

describe('highlightParts', () => {
  it('marks every match of each word', () => {
    expect(highlightParts('Trip to Rome, Rome again', 'rome')).toEqual([
      { text: 'Trip to ', match: false }, { text: 'Rome', match: true }, { text: ', ', match: false },
      { text: 'Rome', match: true }, { text: ' again', match: false },
    ]);
  });

  it('keeps markup as plain text', () => {
    const parts = highlightParts('<b>bold</b>', 'bold');
    expect(parts.map((part) => part.text).join('')).toBe('<b>bold</b>');
    expect(parts).toEqual([{ text: '<b>', match: false }, { text: 'bold', match: true }, { text: '</b>', match: false }]);
  });

  it('returns the whole text unmarked without a query', () => {
    expect(highlightParts('Notes', '')).toEqual([{ text: 'Notes', match: false }]);
  });
});
