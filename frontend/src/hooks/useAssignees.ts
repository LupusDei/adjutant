import { useMemo } from 'react';

import { api } from '../services/api';
import { usePolling } from './usePolling';

/**
 * Names of the agents a task can be handed to right now, in alphabetical order.
 * Empty until the list loads, and whenever it cannot be loaded.
 */
export function useAssignees(enabled = true): string[] {
  const { data: agents } = usePolling(() => api.agents.list(), { enabled });

  return useMemo(
    () =>
      (agents ?? [])
        .filter((agent) => agent.status !== 'offline')
        .map((agent) => agent.name)
        .sort((a, b) => a.localeCompare(b)),
    [agents],
  );
}
