/** Tests for the task detail panel. */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';

import { TaskPanel } from '../../src/components/tasks/TaskPanel';
import type { Task } from '../../src/types/tasks';
import { fakeApi, removeOnServer, resetFakeApi } from '../fixtures/fake-tasks-api';
import { makeTask } from '../fixtures/tasks';

const { fetchTaskCost } = vi.hoisted(() => ({ fetchTaskCost: vi.fn() }));

vi.mock('../../src/services/api', async () => {
  const { fakeApi: api } = await import('../fixtures/fake-tasks-api');
  return { api };
});

vi.mock('../../src/services/api-costs', () => ({ costApi: { fetchTaskCost } }));

vi.mock('../../src/contexts/CommunicationContext', () => {
  const actions = { subscribeTasks: () => () => undefined };
  return { useCommunicationActions: () => actions };
});

const parent = makeTask({
  id: 'T-1',
  title: 'Replace the tracker',
  description: 'Keep it **small**.',
  status: 'in_progress',
  assignee: 'raynor',
  createdBy: 'nova',
});
const first = makeTask({ id: 'T-2', parentId: 'T-1', title: 'Write the migration', status: 'done' });
const second = makeTask({ id: 'T-3', parentId: 'T-1', title: 'Convert the routes' });

const onOpen = vi.fn();
const onClose = vi.fn();

async function renderPanel(taskId: string) {
  render(
    <TaskPanel
      taskId={taskId}
      agents={['nova', 'raynor']}
      onOpen={onOpen}
      onClose={onClose}
      onCreate={(input) => fakeApi.tasks.create(input)}
      onUpdate={async (id, patch) => { await fakeApi.tasks.update(id, patch); }}
      onDelete={async (id) => { await fakeApi.tasks.remove(id); }}
    />,
  );
  await screen.findByRole('heading', { level: 3 });
}

function reset(tasks: Task[] = [parent, first, second]) {
  resetFakeApi(tasks);
  fetchTaskCost.mockRejectedValue(new Error('no cost data'));
}

beforeEach(() => { reset(); });

describe('TaskPanel', () => {
  it('should show the task, its description and its subtasks', async () => {
    await renderPanel('T-1');

    expect(screen.getByRole('heading', { name: 'Replace the tracker' })).toBeTruthy();
    expect(screen.getByText('small').tagName).toBe('STRONG');
    expect(screen.getByText(/added by nova/i)).toBeTruthy();
    const subtasks = screen.getByRole('region', { name: /subtasks/i });
    expect(within(subtasks).getByText('1 of 2 done')).toBeTruthy();
    expect(within(subtasks).getAllByRole('listitem')).toHaveLength(2);
  });

  it('should change status, priority and assignee straight away', async () => {
    await renderPanel('T-1');

    fireEvent.click(screen.getByRole('button', { name: 'To do' }));
    expect(screen.getByRole('button', { name: 'To do' }).getAttribute('aria-pressed')).toBe('true');
    await waitFor(() => { expect(fakeApi.tasks.update).toHaveBeenCalledWith('T-1', { status: 'todo' }); });

    fireEvent.change(screen.getByLabelText('Priority'), { target: { value: 'high' } });
    await waitFor(() => { expect(fakeApi.tasks.update).toHaveBeenCalledWith('T-1', { priority: 'high' }); });

    fireEvent.change(screen.getByLabelText('Assigned to'), { target: { value: '' } });
    await waitFor(() => { expect(fakeApi.tasks.update).toHaveBeenCalledWith('T-1', { assignee: null }); });
    expect(screen.getByLabelText<HTMLSelectElement>('Assigned to').value).toBe('');
  });

  it('should put the old value back and say why when a change is refused', async () => {
    await renderPanel('T-1');
    fakeApi.tasks.update.mockRejectedValueOnce(new Error('Request timed out'));

    fireEvent.change(screen.getByLabelText('Priority'), { target: { value: 'high' } });

    expect((await screen.findByRole('alert')).textContent).toContain('Request timed out');
    await waitFor(() => { expect(screen.getByLabelText<HTMLSelectElement>('Priority').value).toBe('normal'); });
  });

  it('should save an edited title and description', async () => {
    await renderPanel('T-1');

    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: ' Simplify the tracker ' } });
    fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'Done properly.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(await screen.findByRole('heading', { name: 'Simplify the tracker' })).toBeTruthy();
    expect(fakeApi.tasks.update).toHaveBeenCalledWith('T-1', {
      title: 'Simplify the tracker', description: 'Done properly.',
    });
  });

  it('should keep the edits open when saving fails', async () => {
    await renderPanel('T-1');
    fakeApi.tasks.update.mockRejectedValueOnce(new Error('Request timed out'));

    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Simplify the tracker' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    expect((await screen.findByRole('alert')).textContent).toContain('Request timed out');
    expect(screen.getByLabelText<HTMLInputElement>('Title').value).toBe('Simplify the tracker');
  });

  it('should leave the editor, not the panel, when Escape is pressed while editing', async () => {
    await renderPanel('T-1');
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));

    fireEvent.keyDown(screen.getByLabelText('Title'), { key: 'Escape' });

    expect(screen.queryByLabelText('Title')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('should add and complete subtasks', async () => {
    await renderPanel('T-1');
    const prompt = screen.getByLabelText('Add a subtask');

    fireEvent.change(prompt, { target: { value: 'Update the docs' } });
    fireEvent.submit(prompt);
    expect(await screen.findByRole('button', { name: /Update the docs/ })).toBeTruthy();
    expect(fakeApi.tasks.create).toHaveBeenCalledWith({
      projectId: 'proj-1', parentId: 'T-1', title: 'Update the docs',
    });

    fireEvent.click(screen.getByRole('button', { name: 'Mark T-3 done' }));
    expect(await screen.findByText('2 of 3 done')).toBeTruthy();
  });

  it('should lead from a subtask to its parent and offer no deeper level', async () => {
    await renderPanel('T-3');
    expect(screen.queryByLabelText('Add a subtask')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /Replace the tracker/ }));

    expect(onOpen).toHaveBeenCalledWith('T-1');
  });

  it('should delete only after confirming, and say what goes with it', async () => {
    await renderPanel('T-1');

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(screen.getByText(/delete T-1 and its 2 subtasks\?/i)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Keep it' }));
    expect(fakeApi.tasks.remove).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete for good' }));

    await waitFor(() => { expect(onClose).toHaveBeenCalled(); });
    expect(fakeApi.tasks.remove).toHaveBeenCalledWith('T-1');
  });

  it('should show the cost when there is one', async () => {
    fetchTaskCost.mockResolvedValue({ taskId: 'T-1', totalCost: 4.123, sessions: [], tokenBreakdown: {} });
    await renderPanel('T-1');

    expect(await screen.findByText(/\$4\.12/)).toBeTruthy();
  });

  it('should say so when the task no longer exists', async () => {
    removeOnServer('T-1');
    render(
      <TaskPanel taskId="T-1" agents={[]} onOpen={onOpen} onClose={onClose}
        onCreate={vi.fn()} onUpdate={vi.fn()} onDelete={vi.fn()} />,
    );

    expect((await screen.findByRole('alert')).textContent).toContain("Task 'T-1' not found");
  });
});
