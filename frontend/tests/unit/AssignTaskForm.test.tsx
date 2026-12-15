/** Tests for handing a waiting task to an agent from its card. */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

import { AssignTaskForm } from '../../src/components/crew/AssignTaskForm';
import { fakeApi, resetFakeApi } from '../fixtures/fake-tasks-api';
import { makeTask } from '../fixtures/tasks';

vi.mock('../../src/services/api', async () => {
  const { fakeApi: api } = await import('../fixtures/fake-tasks-api');
  return { api };
});

vi.mock('../../src/contexts/CommunicationContext', () => {
  const actions = { subscribeTasks: () => () => undefined };
  return { useCommunicationActions: () => actions };
});

vi.mock('../../src/contexts/ProjectContext', () => ({
  useProject: () => ({
    projects: [{ id: 'proj-1', name: 'adjutant' }, { id: 'proj-2', name: 'bloomfolio' }],
  }),
}));

const onClose = vi.fn();

async function renderForm() {
  render(<AssignTaskForm agentName="raynor" projectName="adjutant" onClose={onClose} />);
  const select = await screen.findByLabelText<HTMLSelectElement>('Task for raynor');
  await waitFor(() => { expect(select.options[0]?.textContent).not.toMatch(/loading/i); });
  return select;
}

const offered = (select: HTMLSelectElement) => [...select.options].slice(1).map((o) => o.value);

beforeEach(() => {
  resetFakeApi([
    makeTask({ id: 'T-1', title: 'Update the docs' }),
    makeTask({ id: 'T-2', assignee: 'nova' }),
    makeTask({ id: 'T-3', status: 'in_progress' }),
    makeTask({ id: 'T-4', projectId: 'proj-2' }),
  ]);
});

describe('AssignTaskForm', () => {
  it("should offer the waiting, unassigned tasks of the agent's project", async () => {
    const select = await renderForm();

    expect(offered(select)).toEqual(['T-1']);
  });

  it('should assign the chosen task and close', async () => {
    const select = await renderForm();

    fireEvent.change(select, { target: { value: 'T-1' } });
    fireEvent.click(screen.getByRole('button', { name: 'ASSIGN' }));

    await waitFor(() => { expect(onClose).toHaveBeenCalled(); });
    expect(fakeApi.tasks.update).toHaveBeenCalledWith('T-1', { assignee: 'raynor' });
  });

  it('should stay open and say why when assigning fails', async () => {
    const select = await renderForm();
    fakeApi.tasks.update.mockRejectedValueOnce(new Error('Request timed out'));

    fireEvent.change(select, { target: { value: 'T-1' } });
    fireEvent.click(screen.getByRole('button', { name: 'ASSIGN' }));

    expect((await screen.findByRole('alert')).textContent).toContain('Request timed out');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('should say so when nothing is waiting', async () => {
    resetFakeApi([]);
    const select = await renderForm();

    expect(select.options[0]?.textContent).toBe('No tasks waiting');
  });
});
