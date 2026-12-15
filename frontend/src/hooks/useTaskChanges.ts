import { useEffect } from 'react';

import { useCommunicationActions } from '../contexts/CommunicationContext';
import type { TaskEvent } from '../types/tasks';

/** Wait this long after a live change before refetching, so a burst costs one refetch. */
export const LIVE_REFRESH_DELAY_MS = 150;

/**
 * Run `refresh` shortly after a relevant task changes on the server. Changes that
 * arrive while a refresh is already scheduled join it.
 *
 * Pass stable callbacks: a new `refresh` or `isRelevant` resubscribes.
 */
export function useTaskChanges(
  refresh: () => Promise<void>,
  isRelevant: (event: TaskEvent) => boolean,
  enabled = true,
): void {
  const { subscribeTasks } = useCommunicationActions();

  useEffect(() => {
    if (!enabled) return;

    let scheduled: ReturnType<typeof setTimeout> | undefined;
    const unsubscribe = subscribeTasks((event) => {
      if (scheduled !== undefined || !isRelevant(event)) return;
      scheduled = setTimeout(() => {
        scheduled = undefined;
        void refresh();
      }, LIVE_REFRESH_DELAY_MS);
    });

    return () => {
      unsubscribe();
      clearTimeout(scheduled);
    };
  }, [enabled, isRelevant, refresh, subscribeTasks]);
}
