import { afterEach, describe, expect, it, vi } from 'vitest';
import { AURA_API_OPERATIONS, AuraApiClient } from '@aura/aura-api-client';
import { ApiError, problemMessage, readProblemBody } from './api-error';
import { CsrfSession } from './csrf-session';
import { AuraHttpTransport, buildOperationUrl, createIdempotencyKey } from './http-transport';
import {
  abortableDelay,
  backoffDelay,
  parseSseBlock,
  readSseStream,
  splitSseBlocks,
  sseHeaders,
} from './sse';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function streamOf(...chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
}

describe('buildOperationUrl', () => {
  it('encodes path values and drops empty query values by default', () => {
    expect(
      buildOperationUrl(
        '/api/v1/tasks/{task_id}',
        { task_id: 'a/b c' },
        {
          limit: 5,
          cursor: undefined,
          status: null,
          q: '',
        },
      ),
    ).toBe('/api/v1/tasks/a%2Fb%20c?limit=5');
  });

  it('keeps null and empty values when only undefined is omitted', () => {
    expect(buildOperationUrl('/x', {}, { a: null, b: '', c: undefined }, 'undefined')).toBe(
      '/x?a=null&b=',
    );
  });

  it('returns the bare path without a query', () => {
    expect(buildOperationUrl('/api/v1/auth/session')).toBe('/api/v1/auth/session');
  });

  it('inserts path values literally, without replacement-pattern expansion', () => {
    expect(buildOperationUrl('/x/{id}/y', { id: "a$&b$`c$'d$$e" })).toBe(
      `/x/${encodeURIComponent("a$&b$`c$'d$$e")}/y`,
    );
  });
});

describe('AuraHttpTransport', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('sends JSON with credentials, caller headers and the configured cache mode', async () => {
    const fetchMock = vi.fn().mockResolvedValue(json({ ok: true }));
    vi.stubGlobal('fetch', fetchMock);
    const transport = new AuraHttpTransport({ cache: 'no-store' });

    const result = await transport.json<{ ok: boolean }>(
      { method: 'POST', pathTemplate: '/api/v1/things/{id}' },
      { path: { id: '7' }, headers: { 'X-CSRF-Token': 'csrf' }, body: { a: 1 } },
    );

    expect(result).toEqual({ ok: true });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/v1/things/7');
    expect(init).toMatchObject({
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
      body: '{"a":1}',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'X-CSRF-Token': 'csrf',
      },
    });
  });

  it('omits Content-Type, body and cache when not needed', async () => {
    const fetchMock = vi.fn().mockResolvedValue(json({}));
    vi.stubGlobal('fetch', fetchMock);

    await new AuraHttpTransport().send({ method: 'GET', pathTemplate: '/x' });

    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(init.body).toBeUndefined();
    expect('cache' in init).toBe(false);
    expect(init.headers).toEqual({ Accept: 'application/json' });
  });

  it('returns undefined for 204', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 204 })));
    await expect(
      new AuraHttpTransport().send({ method: 'DELETE', pathTemplate: '/x' }),
    ).resolves.toBe(undefined);
  });

  it('returns binary responses unread with their headers', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response('abc', {
          headers: {
            'Content-Type': 'text/plain',
            'Content-Length': '3',
            'Content-Disposition': 'attachment; filename="a.txt"',
          },
        }),
      ),
    );
    const result = (await new AuraHttpTransport().send({
      method: 'GET',
      pathTemplate: '/file',
      responseMode: 'binary',
    })) as {
      body: ReadableStream;
      contentType: string;
      contentLength: number;
      contentDisposition: string;
    };

    expect(result.contentType).toBe('text/plain');
    expect(result.contentLength).toBe(3);
    expect(result.contentDisposition).toBe('attachment; filename="a.txt"');
    expect(await new Response(result.body).text()).toBe('abc');
  });

  it('maps failures with the default ApiError', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({}, 503)));
    const error = await new AuraHttpTransport()
      .send({ method: 'GET', pathTemplate: '/x' })
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 503, retryable: true });
  });

  it('uses the caller error mapper', async () => {
    class FeatureError extends ApiError {}
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({ detail: 'Nope' }, 404)));
    const transport = new AuraHttpTransport({
      toError: async (response) =>
        new FeatureError(response.status, problemMessage(await readProblemBody(response)) || 'x'),
    });

    await expect(transport.send({ method: 'GET', pathTemplate: '/x' })).rejects.toEqual(
      expect.objectContaining({ status: 404, message: 'Nope' }),
    );
  });

  it('links the caller signal and aborts in-flight requests on abortAll', async () => {
    const seen: AbortSignal[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            seen.push(init.signal as AbortSignal);
            init.signal?.addEventListener('abort', () => reject(init.signal?.reason));
          }),
      ),
    );
    const transport = new AuraHttpTransport();
    const caller = new AbortController();
    const first = transport.send({ method: 'GET', pathTemplate: '/a' }, { signal: caller.signal });
    const second = transport.send({ method: 'GET', pathTemplate: '/b' });

    caller.abort(new Error('caller cancelled'));
    await expect(first).rejects.toThrow('caller cancelled');
    expect(seen[1].aborted).toBe(false);

    transport.abortAll();
    await expect(second).rejects.toBeDefined();
    expect(seen[1].aborted).toBe(true);
  });

  it('starts aborted when the caller signal already aborted', async () => {
    const fetchMock = vi.fn((_url: string, init: RequestInit) =>
      init.signal?.aborted ? Promise.reject(init.signal.reason) : Promise.resolve(json({})),
    );
    vi.stubGlobal('fetch', fetchMock);
    const caller = new AbortController();
    caller.abort(new Error('already'));

    await expect(
      new AuraHttpTransport().send(
        { method: 'GET', pathTemplate: '/x' },
        { signal: caller.signal },
      ),
    ).rejects.toThrow('already');
  });

  it('backs AuraApiClient with generated operation descriptors', async () => {
    const fetchMock = vi.fn().mockResolvedValue(json({ csrfToken: 'token' }));
    vi.stubGlobal('fetch', fetchMock);
    const client = new AuraApiClient(new AuraHttpTransport());

    const session = await client.execute('getSession', {
      path: {},
      query: {},
      headers: {},
      body: undefined as never,
    });

    expect(session).toEqual({ csrfToken: 'token' });
    expect(fetchMock.mock.calls[0][0]).toBe(AURA_API_OPERATIONS.getSession.pathTemplate);
  });
});

describe('ApiError and problem bodies', () => {
  it('defaults retryable to false and keeps code', () => {
    const error = new ApiError(409, 'Changed', { code: 'version_conflict' });
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('ApiError');
    expect(error.retryable).toBe(false);
    expect(error.code).toBe('version_conflict');
  });

  it('reads message before detail and tolerates non-JSON bodies', async () => {
    expect(problemMessage(await readProblemBody(json({ message: 'A', detail: 'B' })))).toBe('A');
    expect(problemMessage(await readProblemBody(json({ detail: 'B' })))).toBe('B');
    expect(await readProblemBody(new Response('not json', { status: 500 }))).toBeNull();
    expect(problemMessage(null)).toBe('');
  });
});

describe('CsrfSession', () => {
  it('deduplicates loads and caches the token', async () => {
    const load = vi.fn().mockResolvedValue('token');
    const session = new CsrfSession(load, () => new Error('changed'));

    await Promise.all([session.ensure(), session.ensure()]);
    await session.ensure();

    expect(load).toHaveBeenCalledTimes(1);
    expect(session.currentToken()).toBe('token');
  });

  it('retries after a failed load (401) instead of caching the failure', async () => {
    const load = vi
      .fn()
      .mockRejectedValueOnce(new ApiError(401, 'Your session has expired.'))
      .mockResolvedValueOnce('fresh');
    const session = new CsrfSession(load, () => new Error('changed'));

    await expect(session.ensure()).rejects.toMatchObject({ status: 401 });
    expect(session.currentToken()).toBe('');
    await session.ensure();
    expect(session.currentToken()).toBe('fresh');
  });

  it('rejects a stale in-flight load after clearSession and reloads next time', async () => {
    let resolve: ((token: string) => void) | undefined;
    const load = vi
      .fn()
      .mockImplementationOnce(() => new Promise<string>((done) => (resolve = done)))
      .mockResolvedValueOnce('second');
    const session = new CsrfSession(load, () => new Error('changed'));

    const first = session.ensure();
    session.clearSession();
    resolve?.('stale');
    await expect(first).rejects.toThrow('changed');
    expect(session.currentToken()).toBe('');

    await session.ensure();
    expect(session.currentToken()).toBe('second');
  });

  it('passes the signal to the loader', async () => {
    const load = vi.fn().mockResolvedValue('token');
    const controller = new AbortController();
    await new CsrfSession(load, () => new Error('changed')).ensure(controller.signal);
    expect(load).toHaveBeenCalledWith(controller.signal);
  });

  function abortableLoad(token: string) {
    return vi.fn(
      (signal?: AbortSignal) =>
        new Promise<string>((resolve, reject) => {
          if (signal?.aborted) return reject(signal.reason);
          signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
          setTimeout(() => resolve(token), 5);
        }),
    );
  }

  it('lets a joiner reload when the first caller aborts the shared load', async () => {
    const load = abortableLoad('token');
    const session = new CsrfSession(load, () => new Error('changed'));
    const first = new AbortController();

    const starter = session.ensure(first.signal);
    const joiner = session.ensure();
    first.abort(new Error('first caller left'));

    await expect(starter).rejects.toThrow('first caller left');
    await expect(joiner).resolves.toBeUndefined();
    expect(session.currentToken()).toBe('token');
    expect(load).toHaveBeenCalledTimes(2);
    expect(load.mock.calls[1][0]).toBeUndefined();
  });

  it('does not retry for a joiner whose own signal also aborted', async () => {
    const load = abortableLoad('token');
    const session = new CsrfSession(load, () => new Error('changed'));
    const shared = new AbortController();

    const starter = session.ensure(shared.signal);
    const joiner = session.ensure(shared.signal);
    shared.abort(new Error('both left'));

    await expect(starter).rejects.toThrow('both left');
    await expect(joiner).rejects.toThrow('both left');
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('still fails joiners when the shared load fails for another reason', async () => {
    const load = vi.fn().mockRejectedValue(new ApiError(401, 'expired'));
    const session = new CsrfSession(load, () => new Error('changed'));
    const first = new AbortController();

    const results = await Promise.allSettled([session.ensure(first.signal), session.ensure()]);

    expect(results.map((result) => result.status)).toEqual(['rejected', 'rejected']);
    expect(load).toHaveBeenCalledTimes(1);
  });
});

describe('SSE helpers', () => {
  it('splits complete blocks and keeps the remainder', () => {
    expect(splitSseBlocks('id: 1\ndata: a\n\nid: 2\r\n\r\nid: 3')).toEqual({
      blocks: ['id: 1\ndata: a', 'id: 2'],
      rest: 'id: 3',
    });
  });

  it('parses fields per the SSE format', () => {
    expect(parseSseBlock(': comment\nid: e1\nevent: update\ndata: {"a":\ndata:1}')).toEqual({
      id: 'e1',
      event: 'update',
      data: '{"a":\n1}',
    });
    expect(parseSseBlock('event: heartbeat')).toEqual({
      id: undefined,
      event: 'heartbeat',
      data: null,
    });
  });

  it('reads a stream across chunk boundaries and reports the truncated rest', async () => {
    const blocks: string[] = [];
    const result = await readSseStream(streamOf('id: 1\nda', 'ta: x\n\nid: 2\n\nid: 3'), (block) =>
      blocks.push(block),
    );
    expect(blocks).toEqual(['id: 1\ndata: x', 'id: 2']);
    expect(result).toEqual({ ended: true, rest: 'id: 3' });
  });

  it('stops without callbacks once aborted', async () => {
    const controller = new AbortController();
    const blocks: string[] = [];
    const result = await readSseStream(
      streamOf('id: 1\n\n', 'id: 2\n\n'),
      (block) => {
        blocks.push(block);
        controller.abort();
      },
      controller.signal,
    );
    expect(blocks).toEqual(['id: 1']);
    expect(result.ended).toBe(false);
  });

  it('builds resume headers', () => {
    expect(sseHeaders('e9')).toEqual({ Accept: 'text/event-stream', 'Last-Event-ID': 'e9' });
    expect(sseHeaders(null)).toEqual({ Accept: 'text/event-stream' });
  });

  it('caps the exponential backoff', () => {
    expect([1, 2, 3, 6, 7].map((attempt) => backoffDelay(attempt))).toEqual([
      250, 500, 1000, 8000, 8000,
    ]);
  });

  it('resolves a delay early on abort', async () => {
    const controller = new AbortController();
    const wait = abortableDelay(60_000, controller.signal);
    controller.abort();
    await expect(wait).resolves.toBeUndefined();
    await expect(abortableDelay(60_000, controller.signal)).resolves.toBeUndefined();
  });
});

describe('createIdempotencyKey', () => {
  it('returns unique keys', () => {
    expect(createIdempotencyKey()).not.toBe(createIdempotencyKey());
  });
});
