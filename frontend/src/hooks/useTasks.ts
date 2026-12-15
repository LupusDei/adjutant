/**
 * useTasks — the tasks of one project (or every project), split by status.
 *
 * The server decides which tasks match and in what order; this hook never sorts or
 * filters on its own. It refetches after live changes, when the page becomes visible
 * again, and once a minute in case the live connection is down.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { api } from '../services/api';
import type { CreateTaskInput, ListTasksParams, Task, TaskEvent, UpdateTaskInput } from '../types/tasks';
import { useTaskChanges } from './useTaskChanges';

/** Finished tasks pile up, so they load a page at a time. */
export const DONE_PAGE_SIZE = 30;

const POLL_INTERVAL_MS = 60_000;

export interface UseTasksOptions {
  /** Project to show, or null for every project. */
  projectId: string | null;
  /** Show only tasks assigned to this agent (or to `user`). */
  assignee?: string | null;
  search?: string;
  /** Fetch and listen only while true, so a hidden tab stays quiet. */
  enabled?: boolean;
}

export interface UseTasksResult {
  inProgress: Task[];
  todo: Task[];
  /** Most recently finished first. */
  done: Task[];
  hasMoreDone: boolean;
  showMoreDone: () => void;
  /** True until the first response for the current project arrives. */
  loading: boolean;
  /** Why the latest load failed. The previous tasks stay on screen. */
  error: string | null;
  refresh: () => Promise<void>;
  createTask: (input: CreateTaskInput) => Promise<Task>;
  /** Shows the change straight away; puts it back and throws if the server refuses. */
  updateTask: (id: string, patch: UpdateTaskInput) => Promise<void>;
  deleteTask: (id: string) => Promise<void>;
}

interface Query {
  projectId: string | null;
  assignee: string | null;
  search: string;
  doneLimit: number;
}

interface Loaded {
  projectId: string | null;
  tasks: Task[];
  hasMoreDone: boolean;
  error: string | null;
}

/**
 * Unfiltered, the list shows top-level tasks and their subtask progress. A filter
 * reaches into subtasks, because that is usually where an agent's own work is.
 */
function toParams({ projectId, assignee, search }: Query): ListTasksParams {
  const params: ListTasksParams = {};
  if (projectId) params.projectId = projectId;
  if (assignee) params.assignee = assignee;
  if (search) params.q = search;
  if (!assignee && !search) params.parentId = 'none';
  return params;
}

export function useTasks({
  projectId,
  assignee = null,
  search = '',
  enabled = true,
}: UseTasksOptions): UseTasksResult {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [doneLimit, setDoneLimit] = useState(DONE_PAGE_SIZE);

  // `refresh` reads the query from a ref so that a mutation finishing after the
  // filters changed refetches what is on screen now, not what was there before.
  const queryRef = useRef<Query>({ projectId, assignee, search, doneLimit });
  const latestRequestRef = useRef(0);

  const refresh = useCallback(async () => {
    const query = queryRef.current;
    const request = ++latestRequestRef.current;
    const params = toParams(query);
    try {
      const [open, done] = await Promise.all([
        api.tasks.list({ ...params, status: 'open' }),
        // One extra row tells us whether there is another page.
        api.tasks.list({ ...params, status: 'done', limit: query.doneLimit + 1 }),
      ]);
      if (request !== latestRequestRef.current) return;
      setLoaded({
        projectId: query.projectId,
        tasks: [...open, ...done.slice(0, query.doneLimit)],
        hasMoreDone: done.length > query.doneLimit,
        error: null,
      });
    } catch (err) {
      if (request !== latestRequestRef.current) return;
      const error = err instanceof Error ? err.message : String(err);
      setLoaded((prev) =>
        prev?.projectId === query.projectId
          ? { ...prev, error }
          : { projectId: query.projectId, tasks: [], hasMoreDone: false, error },
      );
    }
  }, []);

  useEffect(() => {
    queryRef.current = { projectId, assignee, search: search.trim(), doneLimit };
    if (!enabled) return;

    void refresh();
    const refreshIfVisible = () => { if (!document.hidden) void refresh(); };
    const timer = setInterval(refreshIfVisible, POLL_INTERVAL_MS);
    document.addEventListener('visibilitychange', refreshIfVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refreshIfVisible);
    };
  }, [projectId, assignee, search, doneLimit, enabled, refresh]);

  const isInScope = useCallback(
    (event: TaskEvent) => projectId === null || event.projectId === projectId,
    [projectId],
  );
  useTaskChanges(refresh, isInScope, enabled);

  const showMoreDone = useCallback(() => {
    setDoneLimit((limit) => limit + DONE_PAGE_SIZE);
  }, []);

  const createTask = useCallback(async (input: CreateTaskInput) => {
    const task = await api.tasks.create(input);
    await refresh();
    return task;
  }, [refresh]);

  const updateTask = useCallback(async (id: string, patch: UpdateTaskInput) => {
    setLoaded((prev) =>
      prev && { ...prev, tasks: prev.tasks.map((t) => (t.id === id ? { ...t, ...patch } : t)) },
    );
    try {
      await api.tasks.update(id, patch);
    } finally {
      await refresh();
    }
  }, [refresh]);

  const deleteTask = useCallback(async (id: string) => {
    await api.tasks.remove(id);
    await refresh();
  }, [refresh]);

  // Anything loaded for another project counts as not loaded yet.
  const current = loaded?.projectId === projectId ? loaded : null;
  const tasks = current?.tasks;
  const lanes = useMemo(() => {
    const withStatus = (status: Task['status']) => (tasks ?? []).filter((t) => t.status === status);
    return { inProgress: withStatus('in_progress'), todo: withStatus('todo'), done: withStatus('done') };
  }, [tasks]);

  return {
    ...lanes,
    hasMoreDone: current?.hasMoreDone ?? false,
    showMoreDone,
    loading: current === null,
    error: current?.error ?? null,
    refresh,
    createTask,
    updateTask,
    deleteTask,
  };
}
