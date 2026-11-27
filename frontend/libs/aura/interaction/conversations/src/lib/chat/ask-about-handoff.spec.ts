import { Injector, signal } from '@angular/core';
import { TestBed, getTestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ASK_ABOUT_MAX_LIST_PAGES, askAboutDroppedNotice, askAboutNotice, clearAskAboutHistoryState, keepAskAboutDocumentsListed, parseAskAboutState,
} from './ask-about-handoff';

try { getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()); } catch { /* already set up */ }

const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const state = (value: unknown): unknown => ({ auraAskAbout: value });

describe('parseAskAboutState', () => {
  it('accepts 1 to 8 unique document ids and a short label', () => {
    expect(parseAskAboutState(state({ documentIds: [id(1)], label: 'Garden plans' }))).toEqual({ documentIds: [id(1)], label: 'Garden plans' });
    const eight = Array.from({ length: 8 }, (_, index) => id(index + 1));
    expect(parseAskAboutState(state({ documentIds: eight, label: '' }))?.documentIds).toEqual(eight);
  });

  it('tidies the label: no control characters, single spaces, trimmed', () => {
    expect(parseAskAboutState(state({ documentIds: [id(1)], label: '  Trip\u0000 notes\n\t2026 ' }))?.label).toBe('Trip notes 2026');
  });

  it.each([
    ['no state', undefined],
    ['null state', null],
    ['state without the key', { other: true }],
    ['a string instead of an object', state('nope')],
    ['ids that are not a list', state({ documentIds: id(1), label: 'x' })],
    ['an empty list', state({ documentIds: [], label: 'x' })],
    ['more than 8 files', state({ documentIds: Array.from({ length: 9 }, (_, index) => id(index + 1)), label: 'x' })],
    ['an id that is not a UUID', state({ documentIds: ['../../etc'], label: 'x' })],
    ['a number id', state({ documentIds: [42], label: 'x' })],
    ['the same file twice', state({ documentIds: [id(1), id(1).toUpperCase()], label: 'x' })],
    ['a missing label', state({ documentIds: [id(1)] })],
    ['a label that is not text', state({ documentIds: [id(1)], label: 7 })],
    ['a label over 200 characters', state({ documentIds: [id(1)], label: 'x'.repeat(201) })],
  ])('ignores %s', (_name, value) => {
    expect(parseAskAboutState(value)).toBeNull();
  });
});

describe('askAboutNotice', () => {
  it('names the collection, or says "the files you picked" without a name', () => {
    expect(askAboutNotice('Q3 planning')).toBe('Asking about "Q3 planning". Write your question.');
    expect(askAboutNotice('')).toBe('Asking about the files you picked. Write your question.');
  });
});

describe('clearAskAboutHistoryState', () => {
  afterEach(() => window.history.replaceState(null, ''));

  it('drops only the handoff and keeps the router\'s own history keys', () => {
    window.history.replaceState({ navigationId: 4, auraAskAbout: { documentIds: [id(1)], label: 'x' } }, '');
    clearAskAboutHistoryState();
    expect(window.history.state).toEqual({ navigationId: 4 });
  });

  it('leaves history alone when there is no handoff', () => {
    const before = { navigationId: 5 };
    window.history.replaceState(before, '');
    const replace = vi.spyOn(window.history, 'replaceState');
    clearAskAboutHistoryState();
    expect(replace).not.toHaveBeenCalled();
    replace.mockRestore();
  });
});

describe('keepAskAboutDocumentsListed', () => {
  afterEach(() => TestBed.resetTestingModule());

  function list(items: string[], nextCursor: string | null) {
    const documents = signal({ items: items.map((item) => ({ id: item })), nextCursor });
    const loading = signal(false);
    const loadMoreError = signal(false);
    const loadMore = vi.fn(async () => undefined);
    return { documents, loading, loadMoreError, loadMore };
  }

  it('pages on until every attached file is in the list, then stops', () => {
    const files = list([id(9)], 'page-2');
    keepAskAboutDocumentsListed(files, () => [id(1)], TestBed.inject(Injector));
    TestBed.tick();
    expect(files.loadMore).toHaveBeenCalledTimes(1);
    files.loading.set(true);
    TestBed.tick();
    expect(files.loadMore).toHaveBeenCalledTimes(1);
    files.documents.set({ items: [{ id: id(9) }, { id: id(1) }], nextCursor: 'page-3' });
    files.loading.set(false);
    TestBed.tick();
    expect(files.loadMore).toHaveBeenCalledTimes(1);
  });

  it('does nothing when the files are already listed or there are no more pages', () => {
    const listed = list([id(1)], 'page-2');
    keepAskAboutDocumentsListed(listed, () => [id(1)], TestBed.inject(Injector));
    const lastPage = list([], null);
    keepAskAboutDocumentsListed(lastPage, () => [id(1)], TestBed.inject(Injector));
    TestBed.tick();
    expect(listed.loadMore).not.toHaveBeenCalled();
    expect(lastPage.loadMore).not.toHaveBeenCalled();
  });

  it('stops quietly once the files are no longer attached', () => {
    const attached = signal<string[]>([]);
    const removed = list([], 'page-2');
    const giveUp = vi.fn();
    keepAskAboutDocumentsListed(removed, () => attached(), TestBed.inject(Injector), giveUp);
    TestBed.tick();
    attached.set([id(1)]);
    TestBed.tick();
    expect(removed.loadMore).not.toHaveBeenCalled();
    expect(giveUp).not.toHaveBeenCalled();
  });

  it('gives up with the unlisted ids when paging fails', () => {
    const failing = list([id(2)], 'page-2');
    failing.loadMoreError.set(true);
    const giveUp = vi.fn();
    keepAskAboutDocumentsListed(failing, () => [id(1), id(2)], TestBed.inject(Injector), giveUp);
    TestBed.tick();
    expect(failing.loadMore).not.toHaveBeenCalled();
    expect(giveUp).toHaveBeenCalledWith([id(1)]);
  });

  it('gives up after the page cap, once, with the files still not listed', () => {
    const endless = list([], 'page-2');
    const giveUp = vi.fn();
    keepAskAboutDocumentsListed(endless, () => [id(1)], TestBed.inject(Injector), giveUp);
    for (let page = 0; page < ASK_ABOUT_MAX_LIST_PAGES + 5; page += 1) {
      TestBed.tick();
      endless.documents.set({ items: [], nextCursor: `page-${page + 3}` });
    }
    TestBed.tick();
    expect(endless.loadMore).toHaveBeenCalledTimes(ASK_ABOUT_MAX_LIST_PAGES);
    expect(giveUp).toHaveBeenCalledTimes(1);
    expect(giveUp).toHaveBeenCalledWith([id(1)]);
  });

  it('gives up when a load ends the list without the files, but not before any load ran', () => {
    const files = list([], null);
    const giveUp = vi.fn();
    keepAskAboutDocumentsListed(files, () => [id(1)], TestBed.inject(Injector), giveUp);
    TestBed.tick();
    expect(giveUp).not.toHaveBeenCalled();
    files.loading.set(true);
    TestBed.tick();
    files.documents.set({ items: [{ id: id(5) }], nextCursor: null });
    files.loading.set(false);
    TestBed.tick();
    expect(giveUp).toHaveBeenCalledWith([id(1)]);
  });
});

describe('askAboutDroppedNotice', () => {
  it('says how many files made it, and how to add the rest', () => {
    expect(askAboutDroppedNotice(3, 5)).toBe('Aura attached 3 of the 5 files. Some older files couldn\'t be attached; add them with Add files.');
    expect(askAboutDroppedNotice(0, 2)).toBe('Aura couldn\'t attach these files. Add them with Add files.');
  });
});
