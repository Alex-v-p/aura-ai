import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuraDocumentCollectionsApi } from './document-collections-api';
import { DocumentCollectionApiError } from './document-collections-models';
import { collectionFixture } from './document-collections-testing';

const SESSION_URL = '/api/v1/auth/session';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function stubFetch(handler: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const fetchMock = vi.fn((url: string, init: RequestInit) =>
    url === SESSION_URL ? Promise.resolve(json({ csrfToken: 'csrf-1' })) : handler(url, init),
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const requests = (fetchMock: ReturnType<typeof stubFetch>) => fetchMock.mock.calls.filter(([url]) => url !== SESSION_URL);

describe('AuraDocumentCollectionsApi', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('lists collections without a session load and bypasses the cache', async () => {
    const fetchMock = stubFetch(() => json({ items: [collectionFixture()] }));
    const result = await new AuraDocumentCollectionsApi().list();
    expect(result.items).toHaveLength(1);
    expect(fetchMock.mock.calls.some(([url]) => url === SESSION_URL)).toBe(false);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/v1/document-collections');
    expect(init).toMatchObject({ method: 'GET', credentials: 'include', cache: 'no-store' });
  });

  it('sends the CSRF header on every change and loads the session once', async () => {
    const fetchMock = stubFetch((_url, init) => (init.method === 'DELETE' && !String(_url).includes('/documents/') ? new Response(null, { status: 204 }) : json(collectionFixture())));
    const api = new AuraDocumentCollectionsApi();

    await api.create('Trip planning');
    await api.rename('c 1', 'Trips');
    await api.addDocuments('c1', ['d1', 'd2', 'd1']);
    await api.removeDocument('c1', 'd2');
    await expect(api.delete('c1')).resolves.toBeUndefined();

    expect(fetchMock.mock.calls.filter(([url]) => url === SESSION_URL)).toHaveLength(1);
    const sent = requests(fetchMock).map(([url, init]) => ({ url, method: init.method, csrf: (init.headers as Record<string, string>)['X-CSRF-Token'], body: init.body ? JSON.parse(init.body as string) : undefined }));
    expect(sent).toEqual([
      { url: '/api/v1/document-collections', method: 'POST', csrf: 'csrf-1', body: { name: 'Trip planning' } },
      { url: '/api/v1/document-collections/c%201', method: 'PATCH', csrf: 'csrf-1', body: { name: 'Trips' } },
      { url: '/api/v1/document-collections/c1/documents', method: 'POST', csrf: 'csrf-1', body: { documentIds: ['d1', 'd2'] } },
      { url: '/api/v1/document-collections/c1/documents/d2', method: 'DELETE', csrf: 'csrf-1', body: undefined },
      { url: '/api/v1/document-collections/c1', method: 'DELETE', csrf: 'csrf-1', body: undefined },
    ]);
  });

  it('lists a collection\'s files through listDocuments with collectionId, status and limit', async () => {
    const fetchMock = stubFetch(() => json({ items: [], nextCursor: null }));
    const api = new AuraDocumentCollectionsApi();
    await api.listDocuments('c1', { status: 'ready', limit: 8 });
    await api.listDocuments('c1', { cursor: 'next' });
    expect(requests(fetchMock).map(([url]) => url)).toEqual([
      '/api/v1/documents?collectionId=c1&limit=8&status=ready',
      '/api/v1/documents?collectionId=c1&limit=100&cursor=next',
    ]);
  });

  it.each([
    [409, { detail: 'collection name already used' }, 'name_taken', 'You already have a collection with this name.'],
    [409, { detail: 'collection limit reached' }, 'limit_reached', 'You can have up to 100 collections. Delete one to make room.'],
    [409, { code: 'collection_limit_reached', detail: 'Conflict' }, 'limit_reached', 'You can have up to 100 collections. Delete one to make room.'],
    [404, { detail: 'collection not found' }, 'collection_not_found', 'This collection no longer exists.'],
    [503, { detail: 'document repository unavailable' }, 'unavailable', "Aura couldn't save that. Try again."],
  ])('maps %i %j to friendly text', async (status, body, reason, message) => {
    stubFetch(() => json(body, status));
    const error = await new AuraDocumentCollectionsApi().create('Trips').catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(DocumentCollectionApiError);
    expect(error).toMatchObject({ status, reason, message });
  });

  it('turns a network failure into the save-failed text', async () => {
    stubFetch(() => Promise.reject(new TypeError('Failed to fetch')));
    await expect(new AuraDocumentCollectionsApi().create('Trips')).rejects.toMatchObject({ status: null, reason: 'unavailable', message: "Aura couldn't save that. Try again." });
  });

  it('loads a fresh CSRF token after clearSession', async () => {
    const fetchMock = stubFetch(() => json(collectionFixture()));
    const api = new AuraDocumentCollectionsApi();
    await api.create('A');
    api.clearSession();
    await api.create('B');
    expect(fetchMock.mock.calls.filter(([url]) => url === SESSION_URL)).toHaveLength(2);
  });

  it('maps a 401 session load to the sign-in text', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(json({ detail: 'unauthenticated' }, 401))));
    await expect(new AuraDocumentCollectionsApi().create('A')).rejects.toMatchObject({ status: 401, reason: 'session', message: 'Your session has expired. Sign in again.' });
  });
});
