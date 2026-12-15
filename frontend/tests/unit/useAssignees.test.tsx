/** Tests for useAssignees: which agents a task can be handed to. */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';

import { useAssignees } from '../../src/hooks/useAssignees';

const { list } = vi.hoisted(() => ({ list: vi.fn() }));
vi.mock('../../src/services/api', () => ({ api: { agents: { list } } }));

beforeEach(() => {
  list.mockReset();
});

describe('useAssignees', () => {
  it('should list running agents by name and leave out offline ones', async () => {
    list.mockResolvedValue([
      { id: 'raynor', name: 'raynor', type: 'agent', project: null, status: 'working' },
      { id: 'nova', name: 'nova', type: 'agent', project: null, status: 'idle' },
      { id: 'zeratul', name: 'zeratul', type: 'agent', project: null, status: 'offline' },
    ]);

    const { result } = renderHook(() => useAssignees());
    expect(result.current).toEqual([]);

    await waitFor(() => { expect(result.current).toEqual(['nova', 'raynor']); });
  });

  it('should be empty when the agent list cannot be loaded', async () => {
    list.mockRejectedValue(new Error('offline'));

    const { result } = renderHook(() => useAssignees());

    await waitFor(() => { expect(list).toHaveBeenCalled(); });
    expect(result.current).toEqual([]);
  });

  it('should not ask for agents until it is enabled', () => {
    renderHook(() => useAssignees(false));

    expect(list).not.toHaveBeenCalled();
  });
});
