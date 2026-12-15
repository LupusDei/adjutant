/**
 * Task tracker types. These mirror `backend/src/types/tasks.ts`, which is the source
 * of truth for the shape.
 */

export type TaskStatus = 'todo' | 'in_progress' | 'done';
export type TaskPriority = 'high' | 'normal' | 'low';

/** `open` is everything that is not done; `all` turns the filter off. */
export type TaskStatusFilter = TaskStatus | 'open' | 'all';

export interface Task {
  /** Short id, e.g. `T-42`. Unique across projects and never reused. */
  id: string;
  projectId: string;
  /** Parent task id, or null for a top-level task. Subtasks go one level deep. */
  parentId: string | null;
  title: string;
  /** Markdown. Empty when there is none. */
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  /** Agent id, `user` for the operator, or null when unassigned. */
  assignee: string | null;
  /** `user` for the operator, otherwise an agent id. */
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  subtaskCount: number;
  subtaskDoneCount: number;
}

/** One task with the things its detail panel shows alongside it. */
export interface TaskDetail extends Task {
  subtasks: Task[];
  parent: Pick<Task, 'id' | 'title' | 'status'> | null;
}

export interface ListTasksParams {
  projectId?: string;
  /** The server defaults to `open`. */
  status?: TaskStatusFilter;
  assignee?: string;
  /** A task id for that task's subtasks, or `none` for top-level tasks only. */
  parentId?: string;
  /** Matches title, description and id. */
  q?: string;
  limit?: number;
}

export interface CreateTaskInput {
  projectId: string;
  title: string;
  description?: string;
  priority?: TaskPriority;
  assignee?: string | null;
  parentId?: string | null;
}

export type UpdateTaskInput = Partial<
  Pick<Task, 'title' | 'description' | 'status' | 'priority' | 'assignee' | 'parentId'>
>;

/** A task change pushed over the live connection. */
export type TaskEvent =
  | { type: 'task:created' | 'task:updated'; projectId: string; task: Task }
  | { type: 'task:deleted'; projectId: string; taskIds: string[] };
