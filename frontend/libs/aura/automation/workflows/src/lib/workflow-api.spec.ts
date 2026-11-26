import { ApiError } from '@aura/aura-http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuraWorkflowApi, WorkflowApiError } from './workflow-api';
import type { WorkflowStreamError } from './workflow-models';

const SESSION_URL = '/api/v1/auth/session';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function sse(...chunks: string[]): Response {
  const encoder = new TextEncoder();
  return new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
        controller.close();
      },
    }),
    { headers: { 'Content-Type': 'text/event-stream' } },
  );
}

function stubFetch(handler: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const fetchMock = vi.fn((url: string, init: RequestInit) =>
    url === SESSION_URL
      ? Promise.resolve(json({ csrfToken: 'csrf-1' }))
      : Promise.resolve(handler(url, init)),
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const published = {
  schemaVersion: 1,
  eventId: '11111111-1111-4111-8111-111111111111',
  eventType: 'workflow.revision.published',
  workflowId: '22222222-2222-4222-8222-222222222222',
  revisionId: '33333333-3333-4333-8333-333333333333',
  version: 2,
  occurredAt: '2026-11-26T09:00:00.000Z',
};

describe('AuraWorkflowApi', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('reads without a session and sends cache-bypassing JSON requests', async () => {
    const fetchMock = stubFetch(() => json({ items: [] }));

    await new AuraWorkflowApi().list();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/v1/workflows');
    expect(init).toMatchObject({ method: 'GET', credentials: 'include', cache: 'no-store' });
  });

  it('loads the CSRF token once and sends it with the idempotency key on mutations', async () => {
    const fetchMock = stubFetch(() => json({ id: 'draft' }));
    const api = new AuraWorkflowApi();

    await api.createDraft({ displayName: 'A' } as never, 'key-1');
    await api.createDraft({ displayName: 'B' } as never, 'key-2');

    expect(fetchMock.mock.calls.filter(([url]) => url === SESSION_URL)).toHaveLength(1);
    const [url, init] = fetchMock.mock.calls[1];
    expect(url).toBe('/api/v1/workflows');
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({
      'X-CSRF-Token': 'csrf-1',
      'Idempotency-Key': 'key-1',
      'Content-Type': 'application/json',
    });
    expect(JSON.parse(init.body as string)).toEqual({ displayName: 'A' });
  });

  it('maps failures to WorkflowApiError using the problem body, then the fallback', async () => {
    stubFetch(() => json({ detail: 'Draft version is stale.' }, 409));
    const error = await new AuraWorkflowApi().get('w1').catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(WorkflowApiError);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 409, message: 'Draft version is stale.' });

    stubFetch(() => new Response('<html>', { status: 500 }));
    await expect(new AuraWorkflowApi().get('w1')).rejects.toMatchObject({
      name: 'WorkflowApiError',
      status: 500,
      message: 'Aura could not complete that workflow action.',
    });
  });

  it('reports offline when the request cannot be sent', async () => {
    stubFetch(() => Promise.reject(new TypeError('Failed to fetch')));
    await expect(new AuraWorkflowApi().list()).rejects.toMatchObject({
      status: 0,
      message: 'Workflow service is unavailable while you are offline.',
    });
  });

  it('rejects a deletion without its target before sending it', async () => {
    const fetchMock = stubFetch(() => json({}));
    await expect(new AuraWorkflowApi().delete('draft', 'w1', null, 1, 'k')).rejects.toMatchObject({
      status: 400,
      message: 'A draft target is required.',
    });
    expect(fetchMock.mock.calls.every(([url]) => url === SESSION_URL)).toBe(true);
  });

  it('streams valid events, skips mismatched ids and reports the end of the stream', async () => {
    const fetchMock = stubFetch(() =>
      sse(
        `id: ${published.eventId}\ndata: ${JSON.stringify(published)}\n\n`,
        `id: other\ndata: ${JSON.stringify({ ...published, version: 3 })}\n\n`,
        'data: not json\n\n',
      ),
    );
    const events: unknown[] = [];
    const errors: WorkflowStreamError[] = [];

    new AuraWorkflowApi().stream(
      (event) => events.push(event),
      (error) => errors.push(error),
      'last-1',
    );

    await vi.waitFor(() => expect(errors).toHaveLength(1));
    expect(events).toEqual([published]);
    expect(errors[0]).toMatchObject({ reason: 'eof' });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/v1/workflows/stream');
    expect(init).toMatchObject({
      credentials: 'include',
      cache: 'no-store',
      headers: { Accept: 'text/event-stream', 'Last-Event-ID': 'last-1' },
    });
  });

  it('reports HTTP and overflow stream failures', async () => {
    stubFetch(() => new Response(null, { status: 503 }));
    const httpErrors: WorkflowStreamError[] = [];
    new AuraWorkflowApi().stream(
      () => undefined,
      (error) => httpErrors.push(error),
    );
    await vi.waitFor(() => expect(httpErrors).toHaveLength(1));
    expect(httpErrors[0]).toMatchObject({ status: 503, reason: 'http' });

    stubFetch(() => sse(`data: ${'x'.repeat(70_000)}\n\n`));
    const overflow: WorkflowStreamError[] = [];
    new AuraWorkflowApi().stream(
      () => undefined,
      (error) => overflow.push(error),
    );
    await vi.waitFor(() => expect(overflow).toHaveLength(1));
    expect(overflow[0]).toMatchObject({ reason: 'overflow' });
  });

  it('stays silent after the caller closes the stream', async () => {
    stubFetch(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) =>
          init.signal?.addEventListener('abort', () => reject(new DOMException('', 'AbortError'))),
        ),
    );
    const onError = vi.fn();
    const close = new AuraWorkflowApi().stream(() => undefined, onError);
    close();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(onError).not.toHaveBeenCalled();
  });
});
