/** Starting a Claude session from the Sessions view, and what a session row offers for it. */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

import { SessionControls } from '../../../../src/components/sessions/SessionControls';
import { StartSession } from '../../../../src/components/sessions/StartSession';
import type { ClaudeSession, SessionStartOptions } from '../../../../src/types';
import { SANDBOX_SESSIONS } from '../../../fixtures/claude-sessions';

const api = vi.hoisted(() => ({
  projects: { list: vi.fn() },
  sessions: { startOptions: vi.fn(), start: vi.fn(), stop: vi.fn(), setPersona: vi.fn() },
}));
vi.mock('../../../../src/services/api', () => ({ api }));

const [, raynor] = SANDBOX_SESSIONS as [ClaudeSession, ClaudeSession];

const OPTIONS: SessionStartOptions = {
  claude: { ready: true, problem: null },
  personas: [
    {
      id: 'p-raynor',
      name: 'Raynor',
      description: 'Marshal turned rebel leader.',
      agentId: 'raynor',
      sessionId: null,
      lastConversations: [{ projectId: '1b4897b1', sessionId: 'b6a1c1d2-0c43-4c55-9f0e-6a1d7e1f3a10', at: '2026-12-16T15:40:23.453Z' }],
    },
    { id: 'p-bob', name: 'Uncle Bob', description: '', agentId: null, sessionId: 'sandbox-nova', lastConversations: [] },
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
  api.projects.list.mockResolvedValue([{ id: '1b4897b1', name: 'corner-shop', path: '/x', sessions: [], createdAt: '' }]);
  api.sessions.startOptions.mockResolvedValue(OPTIONS);
  api.sessions.start.mockResolvedValue({ session: raynor, resumed: true });
  api.sessions.stop.mockResolvedValue({ session: null });
  api.sessions.setPersona.mockResolvedValue({ session: raynor });
});

async function openSheet() {
  render(<StartSession />);
  fireEvent.click(screen.getByRole('button', { name: 'START SESSION' }));
  await screen.findByRole('option', { name: 'Raynor' });
}

describe('StartSession', () => {
  it('starts a session in the project with the persona and mode chosen, continuing its last conversation', async () => {
    await openSheet();
    fireEvent.change(screen.getByLabelText('PERSONA'), { target: { value: 'p-raynor' } });
    fireEvent.click(screen.getByLabelText(/AUTO/));
    expect(screen.getByLabelText(/Continue Raynor's last conversation here/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'START' }));

    await waitFor(() => { expect(screen.queryByRole('dialog')).toBeNull(); });
    expect(api.sessions.start).toHaveBeenCalledWith({ projectId: '1b4897b1', personaId: 'p-raynor', permissionMode: 'auto', resume: true });
  });

  it("doesn't offer a persona that is in a session already", async () => {
    await openSheet();
    const bob = screen.getByRole('option', { name: 'Uncle Bob (in a session)' });
    expect((bob as HTMLOptionElement).disabled).toBe(true);
  });

  it('says why a session could not start, and stays open', async () => {
    api.sessions.start.mockRejectedValue(new Error('Claude Code asks once whether to turn on Remote Control.'));
    await openSheet();
    fireEvent.click(screen.getByRole('button', { name: 'START' }));

    expect((await screen.findByRole('alert')).textContent).toContain('Remote Control');
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it("says when sessions can't be started at all", async () => {
    api.sessions.startOptions.mockResolvedValue({ ...OPTIONS, claude: { ready: false, problem: 'Run `claude auth login` once.' } });
    await openSheet();
    expect(screen.getByRole('alert').textContent).toContain('claude auth login');
    expect((screen.getByRole('button', { name: 'START' })).disabled).toBe(true);
  });
});

describe('SessionControls', () => {
  const started: ClaudeSession = { ...raynor, persona: { id: 'p-raynor', name: 'Raynor' }, startedByAdjutant: true, permissionMode: 'bypass' };

  it('shows the persona and how a session Adjutant started asks, and stops it after a second click', async () => {
    render(<SessionControls session={started} />);
    expect(screen.getByText('Raynor')).toBeTruthy();
    expect(screen.getByText('ADJUTANT · BYPASS')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'STOP' }));
    expect(api.sessions.stop).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'CONFIRM STOP' }));
    await waitFor(() => { expect(api.sessions.stop).toHaveBeenCalledWith(raynor.id); });
  });

  it('offers no Stop for a session the user started', () => {
    render(<SessionControls session={raynor} />);
    expect(screen.queryByRole('button', { name: 'STOP' })).toBeNull();
  });

  it('gives a running session a persona', async () => {
    render(<SessionControls session={raynor} />);
    fireEvent.click(screen.getByRole('button', { name: 'PERSONA' }));
    await screen.findByRole('option', { name: 'Raynor' });
    fireEvent.change(screen.getByLabelText('Persona'), { target: { value: 'p-raynor' } });
    fireEvent.click(screen.getByRole('button', { name: 'APPLY' }));
    await waitFor(() => { expect(api.sessions.setPersona).toHaveBeenCalledWith(raynor.id, 'p-raynor'); });
  });
});
