import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@aura/aura-http';
import { AuraToolPolicyApi, ToolPolicyApiError } from './tool-policy-api';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function stubFetch(
  handler: (url: string, init: RequestInit) => Response,
): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn(async (url: string, init: RequestInit) =>
    url === '/api/v1/auth/session' ? json({ csrfToken: 'csrf-1' }) : handler(url, init),
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('AuraToolPolicyApi', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('loads the session once for reads', async () => {
    const fetchMock = stubFetch(() => json({ items: [] }));
    const api = new AuraToolPolicyApi();

    await api.listCatalog();
    await api.listPolicies('agent-1');

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      '/api/v1/auth/session',
      '/api/v1/tools',
      '/api/v1/agents/agent-1/tool-policies',
    ]);
  });

  it('attaches a policy with CSRF and idempotency headers', async () => {
    const fetchMock = stubFetch(() => new Response(null, { status: 204 }));

    await new AuraToolPolicyApi().attachPolicy('agent-1', 'policy/2', 4);

    const [url, init] = fetchMock.mock.calls[1] as [string, RequestInit];
    const headers = init.headers as Record<string, string>;
    expect(url).toBe('/api/v1/agents/agent-1/tool-policies/policy%2F2/attach');
    expect(init.method).toBe('POST');
    expect(headers['X-CSRF-Token']).toBe('csrf-1');
    expect(headers['Idempotency-Key']).toMatch(/\S+/);
    expect(JSON.parse(init.body as string)).toEqual({ expectedAgentVersion: 4 });
  });

  it('prefers the problem message, then falls back to status text', async () => {
    const api = new AuraToolPolicyApi();
    stubFetch(() => json({ message: 'Grant is not allowed.' }, 422));
    const withMessage = await api.createPolicy('agent-1', [], 1).catch((error) => error);
    expect(withMessage).toBeInstanceOf(ToolPolicyApiError);
    expect(withMessage).toBeInstanceOf(ApiError);
    expect(withMessage).toMatchObject({ status: 422, message: 'Grant is not allowed.' });

    stubFetch(() => json({ detail: 'Detail text' }, 400));
    await expect(api.createPolicy('agent-1', [], 1)).rejects.toMatchObject({
      message: 'Detail text',
    });

    stubFetch(() => new Response('not json', { status: 409 }));
    await expect(api.createPolicy('agent-1', [], 1)).rejects.toMatchObject({
      status: 409,
      message: 'This agent changed elsewhere. Refresh and try again.',
    });

    stubFetch(() => json({}, 401));
    await expect(api.listCatalog()).rejects.toMatchObject({
      message: 'Sign in to manage tool policies.',
    });

    stubFetch(() => json({}, 500));
    await expect(api.listCatalog()).rejects.toMatchObject({
      message: 'We could not complete that tool policy change.',
    });
  });
});
