import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApprovalApiError } from './approval-models';
import { AuraApprovalsApi } from './approvals-api';

// Event validity is owned by the models; the transport only frames and forwards payloads.
vi.mock('./approval-models', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./approval-models')>()),
  isValidApprovalEvent: (value: unknown) => (value as { eventId?: unknown }).eventId === 'e1',
}));

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function sse(...chunks: string[]): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
  return new Response(body, { headers: { 'Content-Type': 'text/event-stream' } });
}

const session = { csrfToken: 'csrf-a' };

describe('AuraApprovalsApi', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('loads the session once and lists with filters', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json(session))
      .mockImplementation(() => Promise.resolve(json({ items: [], nextCursor: null })));
    vi.stubGlobal('fetch', fetchMock);
    const api = new AuraApprovalsApi();

    await api.list('c1', 'pending');
    await api.get('a 1');

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[1][0]).toBe('/api/v1/approvals?limit=50&cursor=c1&status=pending');
    expect(fetchMock.mock.calls[2][0]).toBe('/api/v1/approvals/a%201');
  });

  it('approves with CSRF, a UUID Idempotency-Key and the expected version', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json(session))
      .mockResolvedValueOnce(json({ id: 'a1', status: 'approved' }));
    vi.stubGlobal('fetch', fetchMock);

    await new AuraApprovalsApi().approve('a1', 2);

    const [url, init] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(url).toBe('/api/v1/approvals/a1/approve');
    expect(init.method).toBe('POST');
    expect(init.body).toBe('{"expectedVersion":2}');
    const headers = init.headers as Record<string, string>;
    expect(headers['X-CSRF-Token']).toBe('csrf-a');
    expect(headers['Idempotency-Key']).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
  });

  it('maps failures to ApprovalApiError with retryability', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(json(session))
        .mockResolvedValueOnce(json({ message: 'Already decided.' }, 409))
        .mockResolvedValueOnce(new Response('', { status: 403 })),
    );
    const api = new AuraApprovalsApi();

    const conflict = await api.reject('a1', 1).catch((error: unknown) => error);
    expect(conflict).toBeInstanceOf(ApprovalApiError);
    expect(conflict).toMatchObject({ status: 409, message: 'Already decided.', retryable: true });
    await expect(api.get('a2')).rejects.toMatchObject({
      status: 403,
      message: 'The approval request could not be completed.',
      retryable: false,
    });
  });

  it('streams events across chunks, ignoring heartbeats and invalid payloads', async () => {
    const event = { eventId: 'e1', approvalId: 'a1' };
    const payload = JSON.stringify(event);
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json(session))
      .mockResolvedValueOnce(
        sse(
          'event: heartbeat\ndata: {"eventId":"e1"}\n\n',
          `id: e1\ndata: ${payload.slice(0, 5)}`,
          `${payload.slice(5)}\n\ndata: {"eventId":"x"}\n\n`,
        ),
      );
    vi.stubGlobal('fetch', fetchMock);
    const received: unknown[] = [];
    const errors: ApprovalApiError[] = [];

    new AuraApprovalsApi().stream(
      'e0',
      (value) => received.push(value),
      (error) => errors.push(error),
    );

    await vi.waitFor(() => expect(errors).toHaveLength(1));
    expect(fetchMock.mock.calls[1][0]).toBe('/api/v1/approvals/stream');
    expect((fetchMock.mock.calls[1][1] as RequestInit).headers).toEqual({
      Accept: 'text/event-stream',
      'Last-Event-ID': 'e0',
    });
    expect(received).toEqual([event]);
    expect(errors[0].message).toBe('The approval stream closed.');
  });

  it('stops with a non-retryable error when an event exceeds the safety limit', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(json(session))
        .mockResolvedValueOnce(sse(`data: ${'x'.repeat(150_000)}\n\n`)),
    );
    const errors: ApprovalApiError[] = [];

    new AuraApprovalsApi().stream(
      undefined,
      () => undefined,
      (error) => errors.push(error),
    );

    await vi.waitFor(() => expect(errors).toHaveLength(1));
    expect(errors[0].retryable).toBe(false);
    expect(errors[0].message).toBe('The approval event exceeded its safety limit.');
  });

  it('reports a 503 stream response as retryable', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(json(session))
        .mockResolvedValueOnce(new Response(null, { status: 503 })),
    );
    const errors: ApprovalApiError[] = [];

    new AuraApprovalsApi().stream(
      undefined,
      () => undefined,
      (error) => errors.push(error),
    );

    await vi.waitFor(() => expect(errors).toHaveLength(1));
    expect(errors[0]).toMatchObject({
      status: 503,
      message: 'The approval stream is temporarily unavailable.',
      retryable: true,
    });
  });
});
