import type { Task, TaskDetail } from '../../src/types/tasks';

/** A task exactly as `GET /api/tasks` returns it, with overrides. */
export function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: 'T-1',
    projectId: 'proj-1',
    parentId: null,
    title: 'Fix the login redirect',
    description: '',
    status: 'todo',
    priority: 'normal',
    assignee: null,
    createdBy: 'user',
    createdAt: '2026-12-14T10:00:00.000Z',
    updatedAt: '2026-12-14T10:00:00.000Z',
    completedAt: null,
    subtaskCount: 0,
    subtaskDoneCount: 0,
    ...overrides,
  };
}

/** A task exactly as `GET /api/tasks/:id` returns it, with overrides. */
export function makeTaskDetail(overrides: Partial<TaskDetail> = {}): TaskDetail {
  return { ...makeTask(), subtasks: [], parent: null, ...overrides };
}
