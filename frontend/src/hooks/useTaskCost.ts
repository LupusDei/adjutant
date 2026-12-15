import { useEffect, useState } from 'react';

import { costApi, type TaskCostResult } from '../services/api-costs';

/**
 * What a task has cost so far, its subtasks included. Null until it is known, and when
 * it cannot be loaded: cost is a footnote, never a reason to show an error.
 */
export function useTaskCost(taskId: string): TaskCostResult | null {
  const [cost, setCost] = useState<TaskCostResult | null>(null);

  useEffect(() => {
    let current = true;
    costApi.fetchTaskCost(taskId).then(
      (result) => { if (current) setCost(result); },
      () => { if (current) setCost(null); },
    );
    return () => { current = false; };
  }, [taskId]);

  return cost?.taskId === taskId ? cost : null;
}
