/** Tests for useTasks: what it asks the server for, and how it stays current. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';

import { LIVE_REFRESH_DELAY_MS } from '../../src/hooks/useTaskChanges';
import { DONE_PAGE_SIZE, useTasks, type UseTasksOptions } from '../../src/hooks/useTasks';
import type { ListTasksParams, Task, TaskEvent } from '../../src/types/tasks';
import { makeTask } from '../fixtures/tasks';

const { list, create, update, remove, subscribers } = vi.hoisted(() => ({
  list: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
  subscribers: new Set<(event: TaskEvent) => void>(),
}));

vi.mock('../../src/services/api', () => ({ api: { tasks: { list, create, update, remove } } }));

vi.mock('../../src/contexts/CommunicationContext', () => {
  const actions = {
    subscribeTasks: (cb: (event: TaskEvent) => void) => {
      subscribers.add(cb);
      return () => { subscribers.delete(cb); };
    },
  };
  return { useCommunicationActions: () => actions };
});

const running = makeTask({ id: 'T-1', status: 'in_progress' });
const waiting = makeTask({ id: 'T-2' });
const finished = makeTask({ id: 'T-3', status: 'done', completedAt: '2026-12-14T12:00:00.000Z' });

/** Serve `open` and `done` requests from two lists, the way the server does. */
function serve(open: Task[], done: Task[]): void {
  list.mockImplementation((params: ListTasksParams) =>
    Promise.resolve(params.status === 'done' ? done.slice(0, params.limit) : open),
  );
}

function push(event: TaskEvent): void {
  act(() => { for (const cb of subscribers) cb(event); });
}

function render(initial: Partial<UseTasksOptions> = {}) {
  return renderHook((props: UseTasksOptions) => useTasks(props), {
    initialProps: { projectId: 'proj-1', ...initial },
  });
}

const ids = (tasks: Task[]): string[] => tasks.map((t) => t.id);

beforeEach(() => {
  vi.resetAllMocks();
  subscribers.clear();
  serve([running, waiting], [finished]);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('useTasks', () => {
  it('should start loading with empty lanes', () => {
    const { result } = render();

    expect(result.current).toMatchObject({ loading: true, error: null, inProgress: [], todo: [], done: [] });
  });

  it('should split the project\'s top-level tasks into lanes', async () => {
    const { result } = render();

    await waitFor(() => { expect(result.current.loading).toBe(false); });

    expect(ids(result.current.inProgress)).toEqual(['T-1']);
    expect(ids(result.current.todo)).toEqual(['T-2']);
    expect(ids(result.current.done)).toEqual(['T-3']);
    expect(list).toHaveBeenCalledWith({ projectId: 'proj-1', parentId: 'none', status: 'open' });
    expect(list).toHaveBeenCalledWith({
      projectId: 'proj-1', parentId: 'none', status: 'done', limit: DONE_PAGE_SIZE + 1,
    });
  });

  it('should ask for every project when none is selected', async () => {
    const { result } = render({ projectId: null });

    await waitFor(() => { expect(result.current.loading).toBe(false); });

    expect(list).toHaveBeenCalledWith({ parentId: 'none', status: 'open' });
  });

  it('should reach into subtasks when the list is filtered', async () => {
    const { rerender } = render({ assignee: 'raynor' });
    await waitFor(() => {
      expect(list).toHaveBeenCalledWith({ projectId: 'proj-1', assignee: 'raynor', status: 'open' });
    });

    rerender({ projectId: 'proj-1', search: '  login ' });

    await waitFor(() => {
      expect(list).toHaveBeenCalledWith({ projectId: 'proj-1', q: 'login', status: 'open' });
    });
  });

  it('should show one page of finished tasks and load more on request', async () => {
    const many = Array.from({ length: DONE_PAGE_SIZE + 5 }, (_, i) =>
      makeTask({ id: `T-${String(100 + i)}`, status: 'done' }));
    serve([], many);
    const { result } = render();
    await waitFor(() => { expect(result.current.done).toHaveLength(DONE_PAGE_SIZE); });
    expect(result.current.hasMoreDone).toBe(true);

    act(() => { result.current.showMoreDone(); });

    await waitFor(() => { expect(result.current.done).toHaveLength(DONE_PAGE_SIZE + 5); });
    expect(result.current.hasMoreDone).toBe(false);
  });

  it('should refetch once for a burst of live changes', async () => {
    const { result } = render();
    await waitFor(() => { expect(result.current.loading).toBe(false); });
    vi.useFakeTimers();
    list.mockClear();
    serve([{ ...running, title: 'Renamed' }], [finished]);

    push({ type: 'task:updated', projectId: 'proj-1', task: running });
    push({ type: 'task:deleted', projectId: 'proj-1', taskIds: ['T-2'] });
    expect(list).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(LIVE_REFRESH_DELAY_MS); });

    expect(list).toHaveBeenCalledTimes(2); // one open request, one done request
    expect(result.current.inProgress[0]?.title).toBe('Renamed');
    expect(result.current.todo).toEqual([]);
  });

  it('should ignore live changes in other projects', async () => {
    const { result } = render();
    await waitFor(() => { expect(result.current.loading).toBe(false); });
    vi.useFakeTimers();
    list.mockClear();

    push({ type: 'task:created', projectId: 'proj-2', task: makeTask({ projectId: 'proj-2' }) });
    await act(async () => { await vi.advanceTimersByTimeAsync(LIVE_REFRESH_DELAY_MS); });

    expect(list).not.toHaveBeenCalled();
  });

  it('should report a failed load and recover on the next one', async () => {
    list.mockRejectedValue(new Error('Server is down'));
    const { result } = render();
    await waitFor(() => { expect(result.current.error).toBe('Server is down'); });
    expect(result.current.loading).toBe(false);

    serve([waiting], []);
    await act(async () => { await result.current.refresh(); });

    expect(result.current.error).toBeNull();
    expect(ids(result.current.todo)).toEqual(['T-2']);
  });

  it('should keep showing the last tasks when a refresh fails', async () => {
    const { result } = render();
    await waitFor(() => { expect(result.current.loading).toBe(false); });

    list.mockRejectedValue(new Error('Server is down'));
    await act(async () => { await result.current.refresh(); });

    expect(result.current.error).toBe('Server is down');
    expect(ids(result.current.inProgress)).toEqual(['T-1']);
  });

  it('should move a task straight away when it is updated', async () => {
    const { result } = render();
    await waitFor(() => { expect(result.current.loading).toBe(false); });
    let finish: () => void = () => undefined;
    update.mockReturnValue(new Promise<void>((resolve) => { finish = resolve; }));

    let pending: Promise<void> = Promise.resolve();
    act(() => { pending = result.current.updateTask('T-2', { status: 'in_progress' }); });
    expect(ids(result.current.inProgress)).toEqual(['T-1', 'T-2']);

    serve([running, { ...waiting, status: 'in_progress' }], [finished]);
    await act(async () => { finish(); await pending; });

    expect(update).toHaveBeenCalledWith('T-2', { status: 'in_progress' });
    expect(ids(result.current.inProgress)).toEqual(['T-1', 'T-2']);
  });

  it('should put a task back and throw when an update fails', async () => {
    const { result } = render();
    await waitFor(() => { expect(result.current.loading).toBe(false); });
    update.mockRejectedValue(new Error('Not allowed'));

    await act(async () => {
      await expect(result.current.updateTask('T-2', { status: 'done' })).rejects.toThrow('Not allowed');
    });

    expect(ids(result.current.todo)).toEqual(['T-2']);
    expect(ids(result.current.done)).toEqual(['T-3']);
  });

  it('should show a created task and drop a deleted one', async () => {
    const { result } = render();
    await waitFor(() => { expect(result.current.loading).toBe(false); });
    const added = makeTask({ id: 'T-4', title: 'New' });
    create.mockResolvedValue(added);
    serve([running, waiting, added], [finished]);

    await act(async () => { await result.current.createTask({ projectId: 'proj-1', title: 'New' }); });
    expect(ids(result.current.todo)).toEqual(['T-2', 'T-4']);

    remove.mockResolvedValue(['T-2']);
    serve([running, added], [finished]);
    await act(async () => { await result.current.deleteTask('T-2'); });

    expect(remove).toHaveBeenCalledWith('T-2');
    expect(ids(result.current.todo)).toEqual(['T-4']);
  });

  it('should never show one project\'s tasks under another', async () => {
    const { result, rerender } = render();
    await waitFor(() => { expect(result.current.loading).toBe(false); });

    // The first project's refresh is still in flight when the project changes.
    const late: ((tasks: Task[]) => void)[] = [];
    list.mockImplementation(() => new Promise<Task[]>((resolve) => { late.push(resolve); }));
    act(() => { void result.current.refresh(); });
    const other = makeTask({ id: 'T-50', projectId: 'proj-2' });
    serve([other], []);
    rerender({ projectId: 'proj-2' });
    expect(result.current).toMatchObject({ loading: true, inProgress: [], todo: [], done: [] });

    await waitFor(() => { expect(ids(result.current.todo)).toEqual(['T-50']); });
    await act(async () => { for (const resolve of late) resolve([running]); await Promise.resolve(); });

    expect(ids(result.current.todo)).toEqual(['T-50']);
    expect(result.current.inProgress).toEqual([]);
  });

  it('should stay idle until it is enabled', async () => {
    const { rerender } = render({ enabled: false });
    expect(list).not.toHaveBeenCalled();
    expect(subscribers.size).toBe(0);

    rerender({ projectId: 'proj-1', enabled: true });

    await waitFor(() => { expect(list).toHaveBeenCalled(); });
    expect(subscribers.size).toBe(1);
  });
});
