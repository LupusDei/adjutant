/** useTask — one task with its subtasks, for the detail panel. */
import { useCallback, useEffect, useRef, useState } from 'react';

import { api } from '../services/api';
import type { TaskDetail, TaskEvent } from '../types/tasks';
import { useTaskChanges } from './useTaskChanges';

export interface UseTaskResult {
  /** Null until it has loaded, and again if it turns out to be deleted. */
  task: TaskDetail | null;
  error: string | null;
  refresh: () => Promise<void>;
}

interface Loaded {
  id: string;
  task: TaskDetail | null;
  error: string | null;
}

function isNotFound(err: unknown): boolean {
  return err instanceof Error && 'code' in err && err.code === 'NOT_FOUND';
}

export function useTask(id: string): UseTaskResult {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const latestRequestRef = useRef(0);

  const refresh = useCallback(async () => {
    const request = ++latestRequestRef.current;
    try {
      const task = await api.tasks.get(id);
      if (request === latestRequestRef.current) setLoaded({ id, task, error: null });
    } catch (err) {
      if (request !== latestRequestRef.current) return;
      const error = err instanceof Error ? err.message : String(err);
      setLoaded((prev) => ({
        id,
        task: prev?.id === id && !isNotFound(err) ? prev.task : null,
        error,
      }));
    }
  }, [id]);

  useEffect(() => { void refresh(); }, [refresh]);

  // A deletion only carries ids, so it may be one of our subtasks: always recheck.
  const isAboutThisTask = useCallback(
    (event: TaskEvent) =>
      event.type === 'task:deleted' || event.task.id === id || event.task.parentId === id,
    [id],
  );
  useTaskChanges(refresh, isAboutThisTask);

  const current = loaded?.id === id ? loaded : null;
  return { task: current?.task ?? null, error: current?.error ?? null, refresh };
}
