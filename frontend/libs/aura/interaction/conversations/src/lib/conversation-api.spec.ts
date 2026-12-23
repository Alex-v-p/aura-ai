import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RunEvent } from '@aura/aura-api-client';
import { AuraConversationApi, ConversationRequestError } from './conversation-api';

const runId = '00000000-0000-0000-0000-000000000001';
const conversationId = '00000000-0000-0000-0000-000000000002';

function event(eventType: RunEvent['eventType'], eventId: string): RunEvent {
  const base = {
    schemaVersion: 1 as const,
    eventId,
    sequence: 1,
    eventType,
    runId,
    conversationId,
    occurredAt: new Date().toISOString(),
  };
  if (eventType === 'heartbeat')
    return { ...base, eventType, data: { serverTime: new Date().toISOString() } };
  if (eventType === 'model.thinking.delta')
    return { ...base, eventType, data: { offset: 0, text: 'private reasoning' } };
  return {
    ...base,
    eventType: 'assistant.delta',
    data: { messageId: '00000000-0000-0000-0000-000000000003', offset: 0, text: 'hello' },
  };
}

describe('AuraConversationApi SSE transport', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('uses SSE id fields as cursors and does not advance on heartbeats', async () => {
    const response = (payload: string): Response => {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(payload));
          controller.close();
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });
    };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        response(
          [
            `id: persisted-1\nevent: assistant.delta\ndata: ${JSON.stringify(event('assistant.delta', 'json-1'))}\n\n`,
            `id: transient-thinking\nevent: model.thinking.delta\ndata: ${JSON.stringify(event('model.thinking.delta', 'thinking-1'))}\n\n`,
            `event: heartbeat\ndata: ${JSON.stringify(event('heartbeat', 'heartbeat-json-id'))}\n\n`,
          ].join(''),
        ),
      )
      .mockResolvedValueOnce(
        response(
          `id: persisted-2\nevent: assistant.delta\ndata: ${JSON.stringify(event('assistant.delta', 'json-2'))}\n\n`,
        ),
      );
    vi.stubGlobal('fetch', fetchMock);

    const received: Array<{ event: RunEvent; cursor?: string }> = [];
    const errors: unknown[] = [];
    new AuraConversationApi().streamRunEvents(
      runId,
      undefined,
      (receivedEvent, cursor) => received.push({ event: receivedEvent, cursor }),
      (error) => errors.push(error),
    );
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    const reconnectCursor = received.find(
      (item) => item.event.eventType === 'assistant.delta',
    )?.cursor;
    new AuraConversationApi().streamRunEvents(
      runId,
      reconnectCursor,
      (receivedEvent, cursor) => received.push({ event: receivedEvent, cursor }),
      (error) => errors.push(error),
    );
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    expect(errors).toEqual([]);
    expect(fetchMock.mock.calls[1]?.[1]).toMatchObject({
      headers: { Accept: 'text/event-stream', 'Last-Event-ID': 'persisted-1' },
    });
    expect(received.map((item) => [item.event.eventType, item.cursor])).toEqual([
      ['assistant.delta', 'persisted-1'],
      ['model.thinking.delta', undefined],
      ['heartbeat', undefined],
      ['assistant.delta', 'persisted-2'],
    ]);
  });
});

describe('AuraConversationApi requests', () => {
  afterEach(() => vi.unstubAllGlobals());

  function json(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  it('reuses the CSRF token from getSession on mutations', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json({ csrfToken: 'csrf-1' }))
      .mockResolvedValueOnce(json({ runId }));
    vi.stubGlobal('fetch', fetchMock);
    const api = new AuraConversationApi();

    await api.getSession();
    await api.createRun(conversationId, 'Hello', 4, 'key-1', 'Europe/Brussels');

    const [url, init] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(url).toBe(`/api/v1/conversations/${conversationId}/runs`);
    expect(init).toMatchObject({
      method: 'POST',
      credentials: 'include',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'X-CSRF-Token': 'csrf-1',
        'Idempotency-Key': 'key-1',
      },
    });
    expect(JSON.parse(init.body as string)).toEqual({
      message: 'Hello',
      conversationVersion: 4,
      clientTimeZone: 'Europe/Brussels',
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('keeps empty filter values but drops undefined ones in list queries', async () => {
    const fetchMock = vi.fn().mockResolvedValue(json({ items: [] }));
    vi.stubGlobal('fetch', fetchMock);

    await new AuraConversationApi().listConversations(undefined, { q: '', modelId: undefined });

    expect(fetchMock.mock.calls[0][0]).toBe('/api/v1/conversations?limit=30&q=');
  });

  it('maps problem bodies to ConversationRequestError', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          json({ message: 'Too busy', code: 'busy', retryable: true, traceId: 't-1' }, 429),
        ),
    );
    const error = await new AuraConversationApi().listModels().catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ConversationRequestError);
    expect(error).toMatchObject({
      name: 'ConversationRequestError',
      message: 'Too busy',
      code: 'busy',
      retryable: true,
      status: 429,
      traceId: 't-1',
    });
  });

  it('falls back to status text when the error body is unreadable', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('oops', { status: 401 })));
    await expect(new AuraConversationApi().listModels()).rejects.toMatchObject({
      message: 'Please sign in to continue.',
      retryable: false,
      status: 401,
    });

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('oops', { status: 502 })));
    await expect(new AuraConversationApi().listModels()).rejects.toMatchObject({
      message: 'We could not complete that request.',
      retryable: true,
      status: 502,
    });
  });

  it('reports stream failures and delivers a final event without a trailing blank line', async () => {
    const body = (payload: string): ReadableStream<Uint8Array> =>
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(payload));
          controller.close();
        },
      });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json({ message: 'Run not found', retryable: false }, 404))
      .mockResolvedValueOnce(
        new Response(
          body(`id: last-1\ndata: ${JSON.stringify(event('assistant.delta', 'json-1'))}`),
          { headers: { 'Content-Type': 'text/event-stream' } },
        ),
      );
    vi.stubGlobal('fetch', fetchMock);
    const errors: unknown[] = [];
    const received: Array<string | undefined> = [];

    new AuraConversationApi().streamRunEvents(
      runId,
      undefined,
      () => undefined,
      (error) => errors.push(error),
    );
    await vi.waitFor(() => expect(errors).toHaveLength(1));
    expect(errors[0]).toMatchObject({ message: 'Run not found', status: 404, retryable: false });
    expect(fetchMock.mock.calls[0][0]).toBe(`/api/v1/runs/${runId}/events`);

    new AuraConversationApi().streamRunEvents(
      runId,
      undefined,
      (_event, cursor) => received.push(cursor),
      (error) => errors.push(error),
    );
    await vi.waitFor(() => expect(received).toEqual(['last-1']));
    expect(errors).toHaveLength(1);
  });

  it('stays silent after close', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init.signal?.addEventListener('abort', () =>
              reject(new DOMException('aborted', 'AbortError')),
            );
          }),
      ),
    );
    const errors: unknown[] = [];
    const subscription = new AuraConversationApi().streamRunEvents(
      runId,
      undefined,
      () => undefined,
      (error) => errors.push(error),
    );
    subscription.close();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(errors).toEqual([]);
  });
});
