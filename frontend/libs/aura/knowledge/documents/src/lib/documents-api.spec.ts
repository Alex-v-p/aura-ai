import type { DocumentUploadSession } from '@aura/aura-api-client';
import { ApiError } from '@aura/aura-http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuraDocumentsApi, DocumentApiError } from './documents-api';

const SESSION_URL = '/api/v1/auth/session';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function stubFetch(handler: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const fetchMock = vi.fn((url: string, init: RequestInit) =>
    url === SESSION_URL ? Promise.resolve(json({ csrfToken: 'csrf-1' })) : handler(url, init),
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

/** Minimal XMLHttpRequest double: records the request and answers on send. */
class FakeXhr {
  static last: FakeXhr | undefined;
  static respond: (xhr: FakeXhr) => void = (xhr) => xhr.finish(200, '{"ok":true}');
  method = '';
  url = '';
  withCredentials = false;
  status = 0;
  responseText = '';
  readonly headers: Record<string, string> = {};
  readonly upload = { addEventListener: vi.fn() };
  private readonly listeners = new Map<string, () => void>();

  constructor() {
    FakeXhr.last = this;
  }
  open(method: string, url: string): void {
    this.method = method;
    this.url = url;
  }
  setRequestHeader(name: string, value: string): void {
    this.headers[name] = value;
  }
  addEventListener(name: string, listener: () => void): void {
    this.listeners.set(name, listener);
  }
  send(): void {
    FakeXhr.respond(this);
  }
  abort(): void {
    this.listeners.get('abort')?.();
  }
  finish(status: number, body: string): void {
    this.status = status;
    this.responseText = body;
    this.listeners.get('load')?.();
  }
}

const uploadSession = {
  id: 'up 1',
  mediaType: 'text/plain',
  version: 4,
} as unknown as DocumentUploadSession;

describe('AuraDocumentsApi', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    FakeXhr.respond = (xhr) => xhr.finish(200, '{"ok":true}');
  });

  it('loads the session once and lists with cache bypass', async () => {
    const fetchMock = stubFetch(() => json({ items: [] }));
    const api = new AuraDocumentsApi();

    await api.list('c1');
    await api.list();

    expect(fetchMock.mock.calls.filter(([url]) => url === SESSION_URL)).toHaveLength(1);
    const [url, init] = fetchMock.mock.calls[1];
    expect(url).toBe('/api/v1/documents?limit=50&cursor=c1');
    expect(init).toMatchObject({
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
    });
  });

  it('limits the list to one collection with the collectionId query', async () => {
    const fetchMock = stubFetch(() => json({ items: [], nextCursor: null }));
    const api = new AuraDocumentsApi();

    await api.list(undefined, 'col-1');
    await api.list('c2', 'col-1');

    expect(fetchMock.mock.calls.slice(1).map(([url]) => url)).toEqual([
      '/api/v1/documents?limit=50&collectionId=col-1',
      '/api/v1/documents?limit=50&cursor=c2&collectionId=col-1',
    ]);
  });

  it('sends CSRF and idempotency headers on mutations', async () => {
    const fetchMock = stubFetch(() => json({ id: 'd1' }));

    await new AuraDocumentsApi().retry('d1', { expectedVersion: 2 } as never, 'key-1');

    const [url, init] = fetchMock.mock.calls[1];
    expect(url).toBe('/api/v1/documents/d1/retry');
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({ 'X-CSRF-Token': 'csrf-1', 'Idempotency-Key': 'key-1' });
    expect(JSON.parse(init.body as string)).toEqual({ expectedVersion: 2 });
  });

  it.each([
    [401, 'Your session has expired. Sign in again.'],
    [404, 'That document is no longer available.'],
    [413, 'This file is larger than 100 MB.'],
    [500, 'Aura could not complete that document action.'],
  ])('maps status %i to public copy', async (status, message) => {
    stubFetch(() => json({ detail: 'internal' }, status));
    const error = await new AuraDocumentsApi().get('d1').catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(DocumentApiError);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ name: 'DocumentApiError', status, message });
  });

  it('downloads binary content with Accept */*', async () => {
    const fetchMock = stubFetch(
      () =>
        new Response('abc', {
          headers: { 'Content-Type': 'text/plain', 'Content-Disposition': 'attachment' },
        }),
    );

    const result = await new AuraDocumentsApi().download('d1');

    expect(fetchMock.mock.calls[1][0]).toBe('/api/v1/documents/d1/content');
    expect(fetchMock.mock.calls[1][1].headers).toMatchObject({ Accept: '*/*' });
    expect(result.contentType).toBe('text/plain');
    expect(result.contentDisposition).toBe('attachment');
    expect(await new Response(result.body).text()).toBe('abc');
  });

  it('cancels uploads before any request when the signal already aborted', async () => {
    const fetchMock = stubFetch(() => json({}));
    const controller = new AbortController();
    controller.abort();

    await expect(
      new AuraDocumentsApi().createUpload({} as never, 'k', controller.signal),
    ).rejects.toMatchObject({ status: 0, message: 'Upload canceled.' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('maps an abort during upload creation to the cancel message', async () => {
    const controller = new AbortController();
    stubFetch(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) =>
          init.signal?.addEventListener('abort', () => reject(new DOMException('', 'AbortError'))),
        ),
    );
    const pending = new AuraDocumentsApi().createUpload({} as never, 'k', controller.signal);
    await new Promise((resolve) => setTimeout(resolve, 0));
    controller.abort();
    await expect(pending).rejects.toMatchObject({ message: 'Upload canceled.' });
  });

  it('rejects a session that changed while loading', async () => {
    let release: (() => void) | undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            release = () => resolve(json({ csrfToken: 'stale' }));
          }),
      ),
    );
    const api = new AuraDocumentsApi();
    const pending = api.get('d1');
    await vi.waitFor(() => expect(release).toBeDefined());
    api.clearSession();
    release?.();
    await expect(pending).rejects.toMatchObject({ status: 401, message: 'Session changed.' });
  });

  it('uploads content through XMLHttpRequest with the session headers', async () => {
    stubFetch(() => json({}));
    vi.stubGlobal('XMLHttpRequest', FakeXhr);

    const receipt = await new AuraDocumentsApi().uploadContent(
      uploadSession,
      new File(['abc'], 'a.txt'),
      () => undefined,
      'key-2',
    );

    expect(receipt).toEqual({ ok: true });
    const xhr = FakeXhr.last as FakeXhr;
    expect(xhr.method).toBe('PUT');
    expect(xhr.url).toBe('/api/v1/documents/uploads/up%201/content');
    expect(xhr.withCredentials).toBe(true);
    expect(xhr.headers).toEqual({
      Accept: 'application/json',
      'Content-Type': 'text/plain',
      'X-CSRF-Token': 'csrf-1',
      'Idempotency-Key': 'key-2',
      'X-Expected-Version': '4',
    });
  });

  it('maps upload failures to public copy', async () => {
    stubFetch(() => json({}));
    vi.stubGlobal('XMLHttpRequest', FakeXhr);
    FakeXhr.respond = (xhr) => xhr.finish(415, 'bad');

    await expect(
      new AuraDocumentsApi().uploadContent(
        uploadSession,
        new File([''], 'a'),
        () => undefined,
        'k',
      ),
    ).rejects.toMatchObject({
      status: 415,
      message: 'Aura could not validate this file type or its contents.',
    });
  });
});
