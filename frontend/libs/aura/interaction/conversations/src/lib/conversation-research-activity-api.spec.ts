import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConversationResearchActivityApi } from './conversation-research-activity-api';

describe('ConversationResearchActivityApi', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('reads a task snapshot without caching and without a session', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ id: 'task-1' }), {
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    await expect(new ConversationResearchActivityApi().getTask('task/1')).resolves.toEqual({
      id: 'task-1',
    });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/v1/tasks/task%2F1');
    expect(init).toMatchObject({
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('rejects with the snapshot status message', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 404 })));

    await expect(new ConversationResearchActivityApi().getTask('task-1')).rejects.toMatchObject({
      status: 404,
      message: 'Task snapshot unavailable (404).',
    });
  });
});
