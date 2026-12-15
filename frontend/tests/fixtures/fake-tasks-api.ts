/**
 * An in-memory stand-in for the parts of the API the Tasks screen uses. It follows the
 * server's rules closely enough for the screen's tests: filtering, subtask counts, and
 * completing a parent together with its subtasks.
 */
import { vi } from 'vitest';

import type { CreateTaskInput, ListTasksParams, Task, TaskDetail, UpdateTaskInput } from '../../src/types/tasks';
import { makeTask } from './tasks';

let tasks: Task[] = [];
let nextId = 100;

function find(id: string): Task {
  const task = tasks.find((t) => t.id === id);
  if (!task) throw Object.assign(new Error(`Task '${id}' not found`), { code: 'NOT_FOUND' });
  return task;
}

function subtasksOf(id: string): Task[] {
  return tasks.filter((t) => t.parentId === id);
}

function withCounts(task: Task): Task {
  const subtasks = subtasksOf(task.id);
  return {
    ...task,
    subtaskCount: subtasks.length,
    subtaskDoneCount: subtasks.filter((t) => t.status === 'done').length,
  };
}

function matches(task: Task, params: ListTasksParams): boolean {
  const { projectId, status = 'open', assignee, parentId, q } = params;
  if (projectId && task.projectId !== projectId) return false;
  if (status === 'open' ? task.status === 'done' : status !== 'all' && task.status !== status) return false;
  if (assignee && task.assignee !== assignee) return false;
  if (parentId && (task.parentId ?? 'none') !== parentId) return false;
  return !q || `${task.id} ${task.title} ${task.description}`.toLowerCase().includes(q.toLowerCase());
}

export const fakeApi = {
  agents: { list: vi.fn() },
  tasks: {
    list: vi.fn((params: ListTasksParams) =>
      Promise.resolve(tasks.filter((t) => matches(t, params)).slice(0, params.limit).map(withCounts))),
    get: vi.fn((id: string): Promise<TaskDetail> => {
      try {
        const task = find(id);
        const parent = task.parentId ? find(task.parentId) : null;
        return Promise.resolve({
          ...withCounts(task),
          subtasks: subtasksOf(id).map(withCounts),
          parent: parent && { id: parent.id, title: parent.title, status: parent.status },
        });
      } catch (err) {
        return Promise.reject(err as Error); // `find` only ever throws an Error
      }
    }),
    create: vi.fn((input: CreateTaskInput) => {
      const task = makeTask({ id: `T-${String(nextId++)}`, ...input });
      tasks.push(task);
      return Promise.resolve(task);
    }),
    update: vi.fn((id: string, patch: UpdateTaskInput) => {
      tasks = tasks.map((t) => {
        if (t.id === id) return { ...t, ...patch };
        return t.parentId === id && patch.status === 'done' ? { ...t, status: 'done' } : t;
      });
      return Promise.resolve({ task: find(id), cascaded: [] });
    }),
    remove: vi.fn((id: string) => {
      const gone = [id, ...subtasksOf(id).map((t) => t.id)];
      tasks = tasks.filter((t) => !gone.includes(t.id));
      return Promise.resolve(gone);
    }),
  },
};

/** Start a test with exactly these tasks and two agents running. */
export function resetFakeApi(initial: Task[]): void {
  tasks = [...initial];
  nextId = 100;
  vi.clearAllMocks();
  fakeApi.agents.list.mockResolvedValue([
    { id: 'nova', name: 'nova', status: 'idle' },
    { id: 'raynor', name: 'raynor', status: 'working' },
  ]);
}

/** Change the server's tasks without going through the screen. */
export function removeOnServer(id: string): void {
  tasks = tasks.filter((t) => t.id !== id);
}
