/** Tests for useTask: loading one task for the detail panel and keeping it current. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';

import { useTask } from '../../src/hooks/useTask';
import { LIVE_REFRESH_DELAY_MS } from '../../src/hooks/useTaskChanges';
import type { TaskEvent } from '../../src/types/tasks';
import { makeTask, makeTaskDetail } from '../fixtures/tasks';

const { get, subscribers } = vi.hoisted(() => ({
  get: vi.fn(),
  subscribers: new Set<(event: TaskEvent) => void>(),
}));

vi.mock('../../src/services/api', () => ({ api: { tasks: { get } } }));

vi.mock('../../src/contexts/CommunicationContext', () => {
  const actions = {
    subscribeTasks: (cb: (event: TaskEvent) => void) => {
      subscribers.add(cb);
      return () => { subscribers.delete(cb); };
    },
  };
  return { useCommunicationActions: () => actions };
});

function push(event: TaskEvent): void {
  act(() => { for (const cb of subscribers) cb(event); });
}

beforeEach(() => {
  vi.resetAllMocks();
  subscribers.clear();
  get.mockImplementation((id: string) => Promise.resolve(makeTaskDetail({ id })));
});

afterEach(() => {
  vi.useRealTimers();
});

describe('useTask', () => {
  it('should load the task', async () => {
    const { result } = renderHook(() => useTask('T-1'));
    expect(result.current).toMatchObject({ task: null, error: null });

    await waitFor(() => { expect(result.current.task?.id).toBe('T-1'); });
  });

  it('should not show the previous task while another one loads', async () => {
    const { result, rerender } = renderHook(({ id }) => useTask(id), { initialProps: { id: 'T-1' } });
    await waitFor(() => { expect(result.current.task?.id).toBe('T-1'); });

    rerender({ id: 'T-2' });
    expect(result.current.task).toBeNull();

    await waitFor(() => { expect(result.current.task?.id).toBe('T-2'); });
  });

  it('should report an error when the task cannot be loaded', async () => {
    get.mockRejectedValue(new Error("Task 'T-9' not found"));

    const { result } = renderHook(() => useTask('T-9'));

    await waitFor(() => { expect(result.current.error).toBe("Task 'T-9' not found"); });
    expect(result.current.task).toBeNull();
  });

  it.each<[string, TaskEvent]>([
    ['itself', { type: 'task:updated', projectId: 'proj-1', task: makeTask({ id: 'T-1' }) }],
    ['a subtask', { type: 'task:created', projectId: 'proj-1', task: makeTask({ id: 'T-2', parentId: 'T-1' }) }],
    ['a deleted task', { type: 'task:deleted', projectId: 'proj-1', taskIds: ['T-2'] }],
  ])('should refetch when a live change is about %s', async (_what, event) => {
    const { result } = renderHook(() => useTask('T-1'));
    await waitFor(() => { expect(result.current.task).not.toBeNull(); });
    vi.useFakeTimers();
    get.mockResolvedValue(makeTaskDetail({ title: 'Changed' }));

    push(event);
    await act(async () => { await vi.advanceTimersByTimeAsync(LIVE_REFRESH_DELAY_MS); });

    expect(result.current.task?.title).toBe('Changed');
  });

  it('should ignore live changes to unrelated tasks', async () => {
    const { result } = renderHook(() => useTask('T-1'));
    await waitFor(() => { expect(result.current.task).not.toBeNull(); });
    vi.useFakeTimers();
    get.mockClear();

    push({ type: 'task:updated', projectId: 'proj-1', task: makeTask({ id: 'T-7' }) });
    await act(async () => { await vi.advanceTimersByTimeAsync(LIVE_REFRESH_DELAY_MS); });

    expect(get).not.toHaveBeenCalled();
  });
});
