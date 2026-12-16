/** The list of Claude Code sessions, and how it follows what their hooks report. */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';

import { useClaudeSessions } from '../../src/hooks/useClaudeSessions';
import type { ClaudeSession } from '../../src/types';
import { SANDBOX_SESSIONS } from '../fixtures/claude-sessions';

vi.mock('../../src/services/api', () => {
  const apiObj = { sessions: { list: vi.fn() } };
  return { api: apiObj, default: apiObj };
});

const live = vi.hoisted(() => {
  const listeners = new Set<(session: ClaudeSession) => void>();
  return {
    listeners,
    /** What the server sends when a session's hooks report. */
    report: (session: ClaudeSession) => { listeners.forEach((listener) => { listener(session); }); },
    actions: {
      subscribeSessions: (listener: (session: ClaudeSession) => void) => {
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

const [nova, raynor] = SANDBOX_SESSIONS as [ClaudeSession, ClaudeSession];

beforeEach(() => {
  vi.mocked(api.sessions.list).mockReset().mockResolvedValue(SANDBOX_SESSIONS);
  live.listeners.clear();
});

describe('useClaudeSessions', () => {
  it('should load the sessions', async () => {
    const { result } = renderHook(() => useClaudeSessions());

    await waitFor(() => { expect(result.current.loading).toBe(false); });
    expect(result.current.sessions.map((s) => s.id)).toEqual(['sandbox-nova', 'sandbox-raynor']);
    expect(result.current.error).toBeNull();
  });

  it('should take a change as it is reported, and put the latest activity first', async () => {
    const { result } = renderHook(() => useClaudeSessions());
    await waitFor(() => { expect(result.current.loading).toBe(false); });

    act(() => { live.report({ ...raynor, status: 'finished', lastActivityAt: '2026-12-16T15:45:00.000Z' }); });

    expect(result.current.sessions.map((s) => [s.id, s.status])).toEqual([
      ['sandbox-raynor', 'finished'],
      ['sandbox-nova', 'waiting'],
    ]);
  });

  it('should add a session that starts', async () => {
    const { result } = renderHook(() => useClaudeSessions());
    await waitFor(() => { expect(result.current.loading).toBe(false); });

    act(() => {
      live.report({ ...nova, id: 'new-one', agentId: 'corner-shop-4f2a', lastActivityAt: '2026-12-16T16:00:00.000Z' });
    });

    expect(result.current.sessions[0]?.id).toBe('new-one');
    expect(result.current.sessions).toHaveLength(3);
  });

  it('should say why the list could not be loaded', async () => {
    vi.mocked(api.sessions.list).mockRejectedValue(new Error('Network error'));

    const { result } = renderHook(() => useClaudeSessions());

    await waitFor(() => { expect(result.current.error).toBe('Network error'); });
  });

  it('should neither load nor listen while it is not shown', () => {
    renderHook(() => useClaudeSessions(false));

    expect(api.sessions.list).not.toHaveBeenCalled();
    expect(live.listeners.size).toBe(0);
  });
});
