/** The Sessions screen: the Claude Code sessions that report to Adjutant, each opening its chat. */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';

import { SessionsView } from '../../../../src/components/sessions/SessionsView';
import type { ClaudeSession } from '../../../../src/types';
import { SANDBOX_SESSIONS } from '../../../fixtures/claude-sessions';

const state = vi.hoisted(() => ({
  value: { sessions: [] as ClaudeSession[], loading: false, error: null as string | null },
}));
vi.mock('../../../../src/hooks/useClaudeSessions', () => ({
  useClaudeSessions: () => state.value,
}));
// The prompts on this screen have their own tests (SessionPrompts.test.tsx).
vi.mock('../../../../src/hooks/useSessionPrompts', () => ({
  useSessionPrompts: () => ({ prompts: [], loading: false, error: null, answer: vi.fn() }),
}));

const [nova, raynor] = SANDBOX_SESSIONS as [ClaudeSession, ClaudeSession];

beforeEach(() => {
  state.value = { sessions: SANDBOX_SESSIONS, loading: false, error: null };
});

describe('SessionsView', () => {
  it('should show project, title, status and last activity of each session', () => {
    render(<SessionsView now={Date.parse('2026-12-16T15:45:30.000Z')} />);

    const row = screen.getByRole('button', { name: /raynor/i });
    expect(within(row).getByText('corner-shop')).toBeTruthy();
    expect(within(row).getByText('Print the receipt after a card payment')).toBeTruthy();
    expect(within(row).getByText('WORKING')).toBeTruthy();
    expect(within(row).getByText('5 min ago')).toBeTruthy();
    expect(within(screen.getByRole('button', { name: /nova/i })).getByText('WAITING FOR YOU')).toBeTruthy();
  });

  it('should open the chat of a session when it is chosen', () => {
    const onOpenChat = vi.fn();
    render(<SessionsView onOpenChat={onOpenChat} />);

    fireEvent.click(screen.getByRole('button', { name: /nova/i }));

    expect(onOpenChat).toHaveBeenCalledWith('nova');
  });

  it('should offer to open the session in the Claude app only when it has an address', () => {
    const remote = { ...raynor, remoteUrl: 'https://claude.ai/code/session_01abc' };
    state.value = { ...state.value, sessions: [nova, remote] };
    render(<SessionsView />);

    const links = screen.getAllByRole('link', { name: /open in claude/i });
    expect(links).toHaveLength(1);
    expect(links[0]?.getAttribute('href')).toBe('https://claude.ai/code/session_01abc');
    expect(links[0]?.getAttribute('rel')).toContain('noopener');
  });

  it('should keep sessions that ended apart from the open ones', () => {
    const ended = { ...raynor, status: 'ended' as const, endedAt: '2026-12-16T15:44:00.000Z' };
    state.value = { ...state.value, sessions: [ended, nova] };
    render(<SessionsView />);

    const endedList = screen.getByRole('list', { name: /ended/i });
    expect(within(endedList).getByText('raynor')).toBeTruthy();
    expect(within(screen.getByRole('list', { name: /open sessions/i })).queryByText('raynor')).toBeNull();
  });

  it('should say how to start a session when there is none', () => {
    state.value = { ...state.value, sessions: [] };
    render(<SessionsView />);

    expect(screen.getByText(/start claude code/i)).toBeTruthy();
  });

  it('should show an error', () => {
    state.value = { ...state.value, error: 'Network error' };
    render(<SessionsView />);

    expect(screen.getByRole('alert').textContent).toContain('Network error');
  });
});
