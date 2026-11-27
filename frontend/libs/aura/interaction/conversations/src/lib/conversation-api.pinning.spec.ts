import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuraConversationApi, ConversationRequestError } from './conversation-api';

const session = { principal: { issuer: 'https://authentik.test', subject: 'owner' }, csrfToken: 'csrf-token', idleExpiresAt: '2026-10-05T20:00:00Z', absoluteExpiresAt: '2026-10-06T12:00:00Z' };

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

async function signedInApi(fetchMock: ReturnType<typeof vi.fn>): Promise<AuraConversationApi> {
  fetchMock.mockResolvedValueOnce(json(session));
  vi.stubGlobal('fetch', fetchMock);
  const api = new AuraConversationApi();
  await api.getSession();
  return api;
}

describe('AuraConversationApi pinning and Library saves', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('posts save-to-library with CSRF and idempotency headers', async () => {
    const fetchMock = vi.fn();
    const api = await signedInApi(fetchMock);
    fetchMock.mockResolvedValueOnce(json({ artifactId: 'artifact-1', title: 'Answer', createdAt: '2026-11-26T08:00:00Z' }, 201));

    await expect(api.saveMessageToLibrary('conversation 1', 'message-1', 'key-1')).resolves.toEqual({ artifactId: 'artifact-1', title: 'Answer', createdAt: '2026-11-26T08:00:00Z' });
    const [url, init] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(url).toBe('/api/v1/conversations/conversation%201/messages/message-1/save-to-library');
    expect(init.method).toBe('POST');
    expect(init.body).toBeUndefined();
    expect(init.headers).toMatchObject({ 'X-CSRF-Token': 'csrf-token', 'Idempotency-Key': 'key-1' });
  });

  it('maps a 409 from save-to-library to a ConversationRequestError', async () => {
    const fetchMock = vi.fn();
    const api = await signedInApi(fetchMock);
    fetchMock.mockResolvedValueOnce(json({ message: 'The answer is still being written.', code: 'answer_streaming' }, 409));

    await expect(api.saveMessageToLibrary('c', 'm', 'k')).rejects.toBeInstanceOf(ConversationRequestError);
  });

  it('sends pinned in the metadata patch body', async () => {
    const fetchMock = vi.fn();
    const api = await signedInApi(fetchMock);
    fetchMock.mockResolvedValueOnce(json({ id: 'c' }));

    await api.updateConversationMetadata('c', { pinned: true, version: 4 }, 'key-2');
    const [url, init] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(url).toBe('/api/v1/conversations/c/metadata');
    expect(init.method).toBe('PATCH');
    expect(JSON.parse(String(init.body))).toEqual({ pinned: true, version: 4 });
  });

  it('passes the pinned filter as a query value', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(json({ items: [], nextCursor: null }));
    vi.stubGlobal('fetch', fetchMock);

    await new AuraConversationApi().listConversations(undefined, { pinned: true, archiveState: 'active' });
    const [url] = fetchMock.mock.calls[0] as [string];
    const query = new URLSearchParams(url.split('?')[1]);
    expect(query.get('pinned')).toBe('true');
    expect(query.get('archiveState')).toBe('active');
  });
});
