/** Tests for the Tasks screen: lanes, adding, completing, filtering and dragging. */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';

import { TasksView } from '../../src/components/tasks/TasksView';
import { fakeApi, resetFakeApi } from '../fixtures/fake-tasks-api';
import { makeTask } from '../fixtures/tasks';

vi.mock('../../src/services/api', async () => {
  const { fakeApi: api } = await import('../fixtures/fake-tasks-api');
  return { api };
});

vi.mock('../../src/services/api-costs', () => ({
  costApi: { fetchTaskCost: () => Promise.reject(new Error('no cost data')) },
}));

vi.mock('../../src/contexts/CommunicationContext', () => {
  const actions = { subscribeTasks: () => () => undefined };
  return { useCommunicationActions: () => actions };
});

const projects = [
  { id: 'proj-1', name: 'adjutant', path: '/code/adjutant', sessions: [], createdAt: '' },
  { id: 'proj-2', name: 'bloomfolio', path: '/code/bloomfolio', sessions: [], createdAt: '' },
];
const project = vi.hoisted(() => ({ selected: 0 as number | null }));
vi.mock('../../src/contexts/ProjectContext', () => ({
  useProject: () => ({
    projects,
    selectedProject: project.selected === null ? null : projects[project.selected],
  }),
}));

const running = makeTask({ id: 'T-1', title: 'Convert the routes', status: 'in_progress', assignee: 'raynor', priority: 'high' });
const waiting = makeTask({ id: 'T-2', title: 'Update the docs' });
const finished = makeTask({ id: 'T-3', title: 'Write the migration', status: 'done', completedAt: '2026-12-14T12:00:00.000Z' });
const elsewhere = makeTask({ id: 'T-4', title: 'Ship the landing page', projectId: 'proj-2' });

const lane = (name: string) => screen.getByRole('region', { name });
const titlesIn = (name: string) =>
  within(lane(name)).queryAllByRole('listitem').map((row) => row.querySelector('.task-title')?.textContent);

async function renderView() {
  render(<TasksView />);
  await waitFor(() => { expect(screen.queryByText(/loading/i)).toBeNull(); });
}

beforeEach(() => {
  project.selected = 0;
  resetFakeApi([running, waiting, finished, elsewhere]);
});

describe('TasksView', () => {
  it('should show the selected project\'s tasks in their lanes', async () => {
    await renderView();

    expect(titlesIn('In progress')).toEqual(['Convert the routes']);
    expect(titlesIn('To do')).toEqual(['Update the docs']);
    expect(titlesIn('Done')).toEqual(['Write the migration']);
    expect(within(lane('In progress')).getByText('raynor')).toBeTruthy();
    expect(within(lane('In progress')).getByText('High')).toBeTruthy();
  });

  it('should add a task when a title is typed and Enter is pressed', async () => {
    await renderView();
    const prompt = screen.getByLabelText<HTMLInputElement>('Add a task to adjutant');

    fireEvent.change(prompt, { target: { value: '  Fix the login redirect ' } });
    fireEvent.change(screen.getByLabelText('Priority'), { target: { value: 'high' } });
    await waitFor(() => { expect(within(screen.getByLabelText('Assign to')).getByText('nova')).toBeTruthy(); });
    fireEvent.change(screen.getByLabelText('Assign to'), { target: { value: 'nova' } });
    fireEvent.submit(prompt);

    await waitFor(() => { expect(titlesIn('To do')).toContain('Fix the login redirect'); });
    expect(fakeApi.tasks.create).toHaveBeenCalledWith({
      projectId: 'proj-1', title: 'Fix the login redirect', priority: 'high', assignee: 'nova',
    });
    await waitFor(() => { expect(prompt.value).toBe(''); });
    expect(screen.getByLabelText<HTMLSelectElement>('Priority').value).toBe('normal');
  });

  it('should keep what was typed and say why when adding fails', async () => {
    await renderView();
    fakeApi.tasks.create.mockRejectedValueOnce(new Error('Request timed out'));
    const prompt = screen.getByLabelText<HTMLInputElement>('Add a task to adjutant');

    fireEvent.change(prompt, { target: { value: 'Fix the login redirect' } });
    fireEvent.submit(prompt);

    expect((await screen.findByRole('alert')).textContent).toContain('Request timed out');
    expect(prompt.value).toBe('Fix the login redirect');
  });

  it('should ask for a project when every project is shown', async () => {
    project.selected = null;
    await renderView();
    expect(titlesIn('To do')).toEqual(['Update the docs', 'Ship the landing page']);
    expect(within(lane('To do')).getByText('bloomfolio')).toBeTruthy();
    const prompt = screen.getByLabelText('Add a task');

    fireEvent.change(prompt, { target: { value: 'New page' } });
    fireEvent.submit(prompt);
    expect((await screen.findByRole('alert')).textContent).toContain('Choose a project');
    expect(fakeApi.tasks.create).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('Project'), { target: { value: 'proj-2' } });
    fireEvent.submit(prompt);
    await waitFor(() => {
      expect(fakeApi.tasks.create).toHaveBeenCalledWith(expect.objectContaining({ projectId: 'proj-2' }));
    });
  });

  it('should complete and reopen a task from its mark', async () => {
    await renderView();

    fireEvent.click(screen.getByRole('button', { name: 'Mark T-2 done' }));
    await waitFor(() => { expect(titlesIn('Done')).toContain('Update the docs'); });

    fireEvent.click(screen.getByRole('button', { name: 'Reopen T-3' }));
    await waitFor(() => { expect(titlesIn('To do')).toEqual(['Write the migration']); });
  });

  it('should say what went wrong when a change is refused', async () => {
    await renderView();
    fakeApi.tasks.update.mockRejectedValueOnce(new Error('Request timed out'));

    fireEvent.click(screen.getByRole('button', { name: 'Mark T-2 done' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('T-2');
    expect(alert.textContent).toContain('Request timed out');
    expect(titlesIn('To do')).toEqual(['Update the docs']);
  });

  it('should move a task when its row is dropped on another lane', async () => {
    await renderView();
    const row = within(lane('To do')).getByRole('listitem');
    const data = new Map<string, string>();
    const dataTransfer = {
      setData: (type: string, value: string) => { data.set(type, value); },
      getData: (type: string) => data.get(type) ?? '',
      get types() { return [...data.keys()]; },
    };

    fireEvent.dragStart(row, { dataTransfer });
    fireEvent.dragOver(lane('In progress'), { dataTransfer });
    fireEvent.drop(lane('In progress'), { dataTransfer });

    await waitFor(() => { expect(titlesIn('In progress')).toEqual(['Convert the routes', 'Update the docs']); });
    expect(fakeApi.tasks.update).toHaveBeenCalledWith('T-2', { status: 'in_progress' });
  });

  it('should narrow the lanes to one agent or a search', async () => {
    await renderView();
    await waitFor(() => { expect(within(screen.getByLabelText('Show tasks for')).getByText('raynor')).toBeTruthy(); });

    fireEvent.change(screen.getByLabelText('Show tasks for'), { target: { value: 'raynor' } });
    await waitFor(() => { expect(titlesIn('To do')).toEqual([]); });
    expect(titlesIn('In progress')).toEqual(['Convert the routes']);

    fireEvent.change(screen.getByLabelText('Show tasks for'), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('Search tasks'), { target: { value: 'docs' } });
    await waitFor(() => { expect(titlesIn('In progress')).toEqual([]); });
    expect(titlesIn('To do')).toEqual(['Update the docs']);
  });

  it('should invite a first task when there are none, and say so when nothing matches', async () => {
    resetFakeApi([]);
    await renderView();
    expect(screen.getByText(/no tasks in adjutant yet/i)).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Search tasks'), { target: { value: 'zzz' } });
    expect(await screen.findByText(/no tasks match/i)).toBeTruthy();
  });

  it('should report a failed load', async () => {
    fakeApi.tasks.list.mockRejectedValue(new Error('Request timed out'));
    render(<TasksView />);

    expect((await screen.findByRole('alert')).textContent).toContain('Request timed out');
    fakeApi.tasks.list.mockReset();
  });

  it('should give focus back to the row when its task moved to another lane meanwhile', async () => {
    await renderView();
    fireEvent.click(within(lane('To do')).getByText('Update the docs'));
    const panel = await screen.findByRole('complementary', { name: 'Task T-2' });
    fireEvent.click(await within(panel).findByRole('button', { name: 'In progress' }));
    await waitFor(() => { expect(titlesIn('In progress')).toContain('Update the docs'); });

    fireEvent.keyDown(panel, { key: 'Escape' });

    expect(document.activeElement?.textContent).toContain('Update the docs');
    expect(lane('In progress').contains(document.activeElement)).toBe(true);
  });

  it('should keep a row marked while one of its subtasks is showing', async () => {
    resetFakeApi([running, waiting, makeTask({ id: 'T-5', title: 'Convert the tests', parentId: 'T-1' })]);
    await renderView();
    const row = within(lane('In progress')).getByText('Convert the routes').closest('li');
    fireEvent.click(within(lane('In progress')).getByText('Convert the routes'));

    fireEvent.click(await within(await screen.findByRole('complementary', { name: 'Task T-1' })).findByText('Convert the tests'));
    const panel = await screen.findByRole('complementary', { name: 'Task T-5' });

    expect(row?.hasAttribute('data-open')).toBe(true);
    fireEvent.keyDown(panel, { key: 'Escape' });
    expect(row?.contains(document.activeElement)).toBe(true);
    expect(row?.hasAttribute('data-open')).toBe(false);
  });

  it('should open a task beside the lanes and close it with Escape', async () => {
    await renderView();
    const title = within(lane('To do')).getByRole('button', { name: /Update the docs/ });

    fireEvent.click(title);
    const panel = await screen.findByRole('complementary', { name: 'Task T-2' });
    expect(await within(panel).findByRole('heading', { name: 'Update the docs' })).toBeTruthy();

    fireEvent.keyDown(panel, { key: 'Escape' });
    expect(screen.queryByRole('complementary')).toBeNull();
  });
});
