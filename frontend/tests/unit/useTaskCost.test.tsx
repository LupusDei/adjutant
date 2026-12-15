/** Tests for useTaskCost: what a task has cost so far. */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';

import { useTaskCost } from '../../src/hooks/useTaskCost';

const { fetchTaskCost } = vi.hoisted(() => ({ fetchTaskCost: vi.fn() }));
vi.mock('../../src/services/api-costs', () => ({ costApi: { fetchTaskCost } }));

function costOf(taskId: string, totalCost: number) {
  return {
    taskId,
    totalCost,
    sessions: [{ sessionId: 's1', cost: totalCost, tokens: { input: 1, output: 2, cacheRead: 3, cacheWrite: 4 } }],
    tokenBreakdown: { input: 1, output: 2, cacheRead: 3, cacheWrite: 4 },
  };
}

beforeEach(() => {
  fetchTaskCost.mockReset();
});

describe('useTaskCost', () => {
  it('should be null until the cost arrives', async () => {
    fetchTaskCost.mockResolvedValue(costOf('T-1', 4.12));

    const { result } = renderHook(() => useTaskCost('T-1'));
    expect(result.current).toBeNull();

    await waitFor(() => { expect(result.current?.totalCost).toBe(4.12); });
    expect(fetchTaskCost).toHaveBeenCalledWith('T-1');
  });

  it('should stay null when the cost is unavailable', async () => {
    fetchTaskCost.mockRejectedValue(new Error('no cost data'));

    const { result } = renderHook(() => useTaskCost('T-1'));

    await waitFor(() => { expect(fetchTaskCost).toHaveBeenCalled(); });
    expect(result.current).toBeNull();
  });

  it('should not show one task\'s cost for another', async () => {
    fetchTaskCost.mockImplementation((id: string) => Promise.resolve(costOf(id, id === 'T-1' ? 4.12 : 0.5)));
    const { result, rerender } = renderHook(({ id }) => useTaskCost(id), { initialProps: { id: 'T-1' } });
    await waitFor(() => { expect(result.current?.totalCost).toBe(4.12); });

    rerender({ id: 'T-2' });
    expect(result.current).toBeNull();

    await waitFor(() => { expect(result.current?.totalCost).toBe(0.5); });
  });
});
