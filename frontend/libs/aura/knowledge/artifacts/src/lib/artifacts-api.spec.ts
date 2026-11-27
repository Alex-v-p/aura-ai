import { ApiError } from '@aura/aura-http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ArtifactApiError, AuraArtifactsApi } from './artifacts-api';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function sessionThen(...responses: Response[]): ReturnType<typeof vi.fn> {
  const queue = [...responses];
  return vi.fn((url: string) =>
    Promise.resolve(
      url === '/api/v1/auth/session' ? json({ csrfToken: 'csrf-1' }) : (queue.shift() ?? json({})),
    ),
  );
}

function download(headers: Record<string, string>, body = 'hello'): Response {
  return new Response(body, { headers });
}

describe('AuraArtifactsApi', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('loads the session once and lists with Accept */* and no-store', async () => {
    const fetchMock = sessionThen(json({ items: [] }), json({ items: [] }));
    vi.stubGlobal('fetch', fetchMock);
    const api = new AuraArtifactsApi();

    await api.list('text/markdown' as never, 'c1');
    await api.list();

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      '/api/v1/auth/session',
      '/api/v1/artifacts?limit=50&mediaType=text%2Fmarkdown&cursor=c1',
      '/api/v1/artifacts?limit=50',
    ]);
    expect(fetchMock.mock.calls[1][1]).toMatchObject({
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
      headers: { Accept: '*/*' },
    });
  });

  it('sends CSRF, idempotency key and expected version on delete', async () => {
    const fetchMock = sessionThen(json({ id: 'a1' }));
    vi.stubGlobal('fetch', fetchMock);

    await new AuraArtifactsApi().delete('a/1', 7, 'key-1');

    const [url, init] = fetchMock.mock.calls[1];
    expect(url).toBe('/api/v1/artifacts/a%2F1/deletions');
    expect(init).toMatchObject({
      method: 'POST',
      body: '{"expectedVersion":7}',
      headers: {
        Accept: '*/*',
        'Content-Type': 'application/json',
        'X-CSRF-Token': 'csrf-1',
        'Idempotency-Key': 'key-1',
      },
    });
  });

  it('restores a version with its number in the path, CSRF, key and expected version', async () => {
    const fetchMock = sessionThen(json({ id: 'a1', currentRevision: 3 }, 201));
    vi.stubGlobal('fetch', fetchMock);

    const result = await new AuraArtifactsApi().restore('a/1', 1, 4, 'key-2');

    const [url, init] = fetchMock.mock.calls[1];
    expect(url).toBe('/api/v1/artifacts/a%2F1/revisions/1/restorations');
    expect(init).toMatchObject({
      method: 'POST',
      body: '{"expectedVersion":4}',
      headers: { 'X-CSRF-Token': 'csrf-1', 'Idempotency-Key': 'key-2' },
    });
    expect(result).toMatchObject({ currentRevision: 3 });
  });

  it('sanitizes and truncates previews', async () => {
    const text = `<script>x</script><b>bold</b>${'a'.repeat(60000)}`;
    const fetchMock = sessionThen(json({ text, truncated: false }));
    vi.stubGlobal('fetch', fetchMock);

    const preview = await new AuraArtifactsApi().preview('a1', 3);

    expect(fetchMock.mock.calls[1][0]).toBe('/api/v1/artifacts/a1/preview?revision=3');
    expect(preview.text.startsWith('xbbold/b')).toBe(true);
    expect(preview.text).toHaveLength(50000);
    expect(preview.truncated).toBe(true);
  });

  it('returns a download that matches the authorized revision', async () => {
    const fetchMock = sessionThen(
      download({
        'Content-Type': 'text/markdown; charset=utf-8',
        'Content-Length': '5',
        'Content-Disposition': 'attachment; filename="a.md"',
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const result = await new AuraArtifactsApi().download('a1', 2, 'text/markdown', 5);

    expect(fetchMock.mock.calls[1][0]).toBe('/api/v1/artifacts/a1/content?revision=2');
    expect(result.contentLength).toBe(5);
    expect(await new Response(result.body).text()).toBe('hello');
  });

  it('rejects a download whose headers do not match', async () => {
    vi.stubGlobal(
      'fetch',
      sessionThen(
        download({
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Length': '5',
          'Content-Disposition': 'attachment',
        }),
      ),
    );

    await expect(
      new AuraArtifactsApi().download('a1', 2, 'text/markdown', 5),
    ).rejects.toMatchObject({
      name: 'ArtifactApiError',
      status: 422,
      message: 'The artifact download did not match its authorized revision.',
    });
  });

  it('maps statuses to artifact messages', async () => {
    vi.stubGlobal('fetch', sessionThen(json({}, 401), json({}, 500)));
    const api = new AuraArtifactsApi();

    const denied = await api.get('a1').catch((error: unknown) => error);
    expect(denied).toBeInstanceOf(ArtifactApiError);
    expect(denied).toBeInstanceOf(ApiError);
    expect(denied).toMatchObject({
      status: 401,
      message: 'Your session no longer has access to artifacts.',
    });
    await expect(api.get('a1')).rejects.toMatchObject({
      status: 500,
      message: 'Aura could not complete that artifact action.',
    });
  });

  it('aborts in-flight requests when the session is cleared', async () => {
    let calls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init: RequestInit) => {
        calls += 1;
        if (url === '/api/v1/auth/session') return Promise.resolve(json({ csrfToken: 'csrf-1' }));
        return new Promise<Response>((_resolve, reject) =>
          init.signal?.addEventListener('abort', () => reject(new Error('aborted'))),
        );
      }),
    );
    const api = new AuraArtifactsApi();
    const pending = api.get('a1');
    await vi.waitFor(() => expect(calls).toBe(2));

    api.clearSession();

    await expect(pending).rejects.toThrow('aborted');
  });
});
