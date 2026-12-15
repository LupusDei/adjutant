/** Tests for the tasks section of the API client: URLs, bodies and unwrapping. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

import { api, ApiError } from '../../src/services/api';
import { makeTask, makeTaskDetail } from '../fixtures/tasks';

const fetchMock = vi.fn();

function respondWith(data: unknown, status = 200): void {
  fetchMock.mockResolvedValue(
    new Response(JSON.stringify({ success: true, data, timestamp: '2026-12-15T00:00:00.000Z' }), { status }),
  );
}

function lastRequest(): { url: string; method: string; body: unknown } {
  const [url, init] = fetchMock.mock.calls.at(-1) as [string, RequestInit];
  return {
    url,
    method: init.method ?? 'GET',
    body: typeof init.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined,
  };
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('api.tasks', () => {
  it('should return the tasks and send only the filters that are set', async () => {
    respondWith({ tasks: [makeTask()], total: 1 });

    const tasks = await api.tasks.list({ projectId: 'proj-1', status: 'done', parentId: 'none', limit: 31 });

    expect(tasks).toEqual([makeTask()]);
    expect(lastRequest().url).toBe('/api/tasks?projectId=proj-1&status=done&parentId=none&limit=31');
  });

  it('should request the bare list when no filter is given', async () => {
    respondWith({ tasks: [], total: 0 });

    await api.tasks.list();

    expect(lastRequest().url).toBe('/api/tasks');
  });

  it('should encode search text when it contains reserved characters', async () => {
    respondWith({ tasks: [], total: 0 });

    await api.tasks.list({ q: 'a&b = c', assignee: 'raynor' });

    const params = new URL(lastRequest().url, 'http://x').searchParams;
    expect(params.get('q')).toBe('a&b = c');
    expect(params.get('assignee')).toBe('raynor');
  });

  it('should return one task with its subtasks', async () => {
    const detail = makeTaskDetail({ subtasks: [makeTask({ id: 'T-2', parentId: 'T-1' })] });
    respondWith({ task: detail });

    expect(await api.tasks.get('T-1')).toEqual(detail);
    expect(lastRequest().url).toBe('/api/tasks/T-1');
  });

  it('should post the new task and return it', async () => {
    respondWith({ task: makeTask() }, 201);

    const created = await api.tasks.create({ projectId: 'proj-1', title: 'Fix the login redirect' });

    expect(created.id).toBe('T-1');
    expect(lastRequest()).toEqual({
      url: '/api/tasks',
      method: 'POST',
      body: { projectId: 'proj-1', title: 'Fix the login redirect' },
    });
  });

  it('should patch a task and return what else moved with it', async () => {
    const task = makeTask({ status: 'done' });
    const cascaded = [makeTask({ id: 'T-2', parentId: 'T-1', status: 'done' })];
    respondWith({ task, cascaded });

    expect(await api.tasks.update('T-1', { status: 'done', assignee: null })).toEqual({ task, cascaded });
    expect(lastRequest()).toEqual({
      url: '/api/tasks/T-1',
      method: 'PATCH',
      body: { status: 'done', assignee: null },
    });
  });

  it('should delete a task and return every removed id', async () => {
    respondWith({ id: 'T-1', deletedIds: ['T-1', 'T-2'] });

    expect(await api.tasks.remove('T-1')).toEqual(['T-1', 'T-2']);
    expect(lastRequest()).toMatchObject({ url: '/api/tasks/T-1', method: 'DELETE' });
  });

  it('should throw the server error when a task does not exist', async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({ success: false, error: { code: 'NOT_FOUND', message: "Task 'T-9' not found" } }),
        { status: 404 },
      ),
    );

    await expect(api.tasks.get('T-9')).rejects.toMatchObject({ code: 'NOT_FOUND', status: 404 });
    await expect(api.tasks.get('T-9').catch((e: unknown) => e instanceof ApiError)).resolves.toBe(true);
  });
});
