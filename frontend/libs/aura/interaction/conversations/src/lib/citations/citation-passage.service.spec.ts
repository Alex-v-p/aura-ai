import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CitationSource } from './citation-models';
import { CitationPassageService } from './citation-passage.service';

beforeAll(() => { try { getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()); } catch { /* already set up */ } });

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
/** Waits until the passage has left 'loading' (the fake Response body is read asynchronously). */
const settled = (passage: () => { status: string }) => vi.waitFor(() => { if (passage().status === 'loading') throw new Error('still loading'); });

const file: CitationSource = { key: 'file:doc-1:section:3', number: 1, title: 'Garden plan.pdf', ref: { kind: 'file', documentId: 'doc-1', locator: 'section:3' } };
const web = (ref: Partial<{ researchId: string | null; taskId: string | null; url: string | null }> = {}): CitationSource => ({
  key: 'web:src-1', number: 2, title: 'Ferry times', claim: 'The crossing takes forty minutes.',
  ref: { kind: 'web', sourceId: 'src-1', url: 'https://example.org/ferry', researchId: null, taskId: null, ...ref },
});
const evidence = {
  sourceId: 'src-1', label: 'Ferry times', url: 'https://example.org/ferry', publisher: null, retrievedAt: '2026-11-23T10:00:00Z', locator: null,
  excerpts: ['Ferries leave hourly. The crossing takes forty minutes.'], truncated: false,
};

describe('CitationPassageService', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  let service: CitationPassageService;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    service = TestBed.inject(CitationPassageService);
  });
  afterEach(() => { vi.unstubAllGlobals(); TestBed.resetTestingModule(); });

  it('stays idle until loaded, then loads a Library passage without caching', async () => {
    fetchMock.mockResolvedValue(json({ documentId: 'doc-1', filename: 'Garden plan.pdf', locator: 'section:3', before: 'Intro. ', text: 'Plant in March.', after: ' Water daily.' }));
    const passage = service.passage(file);
    expect(passage()).toEqual({ status: 'idle' });
    service.load(file);
    expect(passage()).toEqual({ status: 'loading' });
    await settled(passage);
    expect(passage()).toEqual({ status: 'ready', before: 'Intro. ', passage: 'Plant in March.', after: ' Water daily.', title: 'Garden plan.pdf' });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/v1/documents/doc-1/passages?locator=section%3A3');
    expect(init).toMatchObject({ method: 'GET', cache: 'no-store', credentials: 'include' });
  });

  it('caches per key: the same signal, no second request once ready', async () => {
    fetchMock.mockResolvedValue(json({ documentId: 'doc-1', filename: 'f', locator: 'section:3', before: '', text: 't', after: '' }));
    service.load(file);
    service.load(file);
    await settled(service.passage(file));
    service.load(file);
    expect(service.passage(file)).toBe(service.passage({ ...file }));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('reads a web passage through the task when there is no research id, and remembers the task', async () => {
    fetchMock.mockImplementation(async (url: string) => (url.startsWith('/api/v1/tasks/') ? json({ id: 'task-1', sourceKind: 'research', sourceId: 'res-9' }) : json(evidence)));
    const first = web({ taskId: 'task-1' });
    service.load(first);
    await settled(service.passage(first));
    expect(service.passage(first)()).toMatchObject({ status: 'ready', before: 'Ferries leave hourly. ', passage: 'The crossing takes forty minutes.', after: '' });
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(['/api/v1/tasks/task-1', '/api/v1/research/res-9/evidence/src-1']);

    const second: CitationSource = { ...web({ taskId: 'task-1' }), key: 'web:src-2', ref: { kind: 'web', sourceId: 'src-2', url: null, researchId: null, taskId: 'task-1' } };
    service.load(second);
    await settled(service.passage(second));
    expect(fetchMock.mock.calls.map(([url]) => url).slice(2)).toEqual(['/api/v1/research/res-9/evidence/src-2']);
  });

  it('uses the research id directly when given', async () => {
    fetchMock.mockResolvedValue(json(evidence));
    service.load(web({ researchId: 'res-1', taskId: 'task-1' }));
    await settled(service.passage(web()));
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(['/api/v1/research/res-1/evidence/src-1']);
  });

  it('is unavailable for a web source without research or task, or a task that isn\'t research', async () => {
    service.load(web());
    await settled(service.passage(web()));
    expect(service.passage(web())()).toEqual({ status: 'unavailable' });
    expect(fetchMock).not.toHaveBeenCalled();

    fetchMock.mockResolvedValue(json({ id: 'task-2', sourceKind: 'workflow_instance', sourceId: 'wf-1' }));
    const other = { ...web({ taskId: 'task-2' }), key: 'web:other' };
    service.load(other);
    await settled(service.passage(other));
    expect(service.passage(other)()).toEqual({ status: 'unavailable' });
  });

  it('maps 404 to gone', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 404 }));
    service.load(file);
    await settled(service.passage(file));
    expect(service.passage(file)()).toEqual({ status: 'gone' });
  });

  it('maps other failures to error and loads again on retry', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 500 }));
    const logs = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    service.load(file);
    await settled(service.passage(file));
    expect(service.passage(file)()).toEqual({ status: 'error' });

    fetchMock.mockResolvedValueOnce(json({ documentId: 'doc-1', filename: 'f', locator: 'section:3', before: '', text: 'Secret passage text', after: '' }));
    service.retry(file);
    expect(service.passage(file)()).toEqual({ status: 'loading' });
    await settled(service.passage(file));
    expect(service.passage(file)()).toMatchObject({ status: 'ready', passage: 'Secret passage text' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(logs).not.toHaveBeenCalled();
    logs.mockRestore();
  });

  it('retries a failed task lookup instead of caching the failure', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('offline'));
    const source = web({ taskId: 'task-1' });
    service.load(source);
    await settled(service.passage(source));
    expect(service.passage(source)()).toEqual({ status: 'error' });

    fetchMock.mockImplementation(async (url: string) => (url.startsWith('/api/v1/tasks/') ? json({ id: 'task-1', sourceKind: 'research', sourceId: 'res-9' }) : json(evidence)));
    service.retry(source);
    await settled(service.passage(source));
    expect(service.passage(source)()).toMatchObject({ status: 'ready' });
  });

  it('shows memories from the inline text: loading while null, ready once given, without requests', () => {
    const memory: CitationSource = { key: 'memory:a1', number: null, title: 'Something Aura remembers', ref: { kind: 'memory', memoryId: 'm1', candidateId: null }, inlinePassage: null };
    expect(service.passage(memory)()).toEqual({ status: 'loading' });
    const loaded = { ...memory, inlinePassage: 'Prefers the morning ferry.' };
    service.load(loaded);
    expect(service.passage(loaded)()).toEqual({ status: 'ready', before: '', passage: 'Prefers the morning ferry.', after: '' });
    expect(service.passage({ ...loaded })).toBe(service.passage(loaded));
    expect(service.passage({ key: 'gone:1', number: 3, title: 'Research source deleted', ref: { kind: 'gone' } })()).toEqual({ status: 'gone' });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
