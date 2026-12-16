/** The permission prompts and questions of sessions, and how they follow the live updates. */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';

import { useSessionPrompts } from '../../src/hooks/useSessionPrompts';
import type { SessionPrompt } from '../../src/types/session-prompts';
import { ANSWERED_ELSEWHERE, PENDING_COMMAND, PENDING_QUESTION } from '../fixtures/session-prompts';

vi.mock('../../src/services/api', () => {
  const apiObj = { prompts: { list: vi.fn(), answer: vi.fn() } };
  return { api: apiObj, default: apiObj };
});

const live = vi.hoisted(() => {
  const listeners = new Set<(prompt: SessionPrompt) => void>();
  return {
    listeners,
    /** What the server sends when a prompt comes or is settled. */
    send: (prompt: SessionPrompt) => { listeners.forEach((listener) => { listener(prompt); }); },
    actions: {
      subscribeSessionPrompts: (listener: (prompt: SessionPrompt) => void) => {
        listeners.add(listener);
        return () => { listeners.delete(listener); };
      },
    },
  };
});
vi.mock('../../src/contexts/CommunicationContext', () => ({
  useCommunicationActions: () => live.actions,
}));

import { api } from '../../src/services/api';

beforeEach(() => {
  vi.mocked(api.prompts.list).mockReset().mockResolvedValue([PENDING_COMMAND]);
  vi.mocked(api.prompts.answer).mockReset();
  live.listeners.clear();
});

describe('useSessionPrompts', () => {
  it('should load the prompts that wait for an answer', async () => {
    const { result } = renderHook(() => useSessionPrompts());

    await waitFor(() => { expect(result.current.loading).toBe(false); });
    expect(result.current.prompts.map((p) => p.id)).toEqual([PENDING_COMMAND.id]);
  });

  it('should add a prompt that comes, oldest first', async () => {
    const { result } = renderHook(() => useSessionPrompts());
    await waitFor(() => { expect(result.current.loading).toBe(false); });

    act(() => { live.send(PENDING_QUESTION); });

    expect(result.current.prompts.map((p) => p.kind)).toEqual(['permission', 'question']);
  });

  it('should drop a prompt once it is answered somewhere else', async () => {
    const { result } = renderHook(() => useSessionPrompts());
    await waitFor(() => { expect(result.current.prompts).toHaveLength(1); });

    act(() => { live.send(ANSWERED_ELSEWHERE); });

    expect(result.current.prompts).toEqual([]);
  });

  it('should drop a prompt it answered', async () => {
    vi.mocked(api.prompts.answer).mockResolvedValue({ ...PENDING_COMMAND, status: 'answered', outcome: 'Allowed in Adjutant' });
    const { result } = renderHook(() => useSessionPrompts());
    await waitFor(() => { expect(result.current.prompts).toHaveLength(1); });

    await act(async () => { await result.current.answer(PENDING_COMMAND.id, { choice: 'allow' }); });

    expect(api.prompts.answer).toHaveBeenCalledWith(PENDING_COMMAND.id, { choice: 'allow' });
    expect(result.current.prompts).toEqual([]);
  });

  it('should load again and pass the error on when the answer comes too late', async () => {
    vi.mocked(api.prompts.answer).mockRejectedValue(new Error('This was settled already: Answered elsewhere'));
    const { result } = renderHook(() => useSessionPrompts());
    await waitFor(() => { expect(result.current.prompts).toHaveLength(1); });
    vi.mocked(api.prompts.list).mockResolvedValue([]);

    await expect(result.current.answer(PENDING_COMMAND.id, { choice: 'allow' })).rejects.toThrow(/settled already/);

    await waitFor(() => { expect(result.current.prompts).toEqual([]); });
  });
});
