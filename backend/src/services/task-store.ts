/**
 * TaskStore — data layer for Adjutant's built-in task tracker.
 *
 * Pure data access over the `tasks` table (migration 040): no HTTP, no MCP, no
 * broadcasts. Side-effects (timeline events, WebSocket fan-out, assignment
 * notifications) live in `task-service.ts`, which is the only caller.
 *
 * Invariants enforced here, because they are about the data itself:
 *   - a subtask's parent exists, is in the same project, and is itself top-level
 *     (one level of nesting only);
 *   - `completed_at` is set exactly while a task is `done`;
 *   - completing a parent completes its open subtasks (reopening does not undo that);
 *   - a change to a subtask never leaves its parent behind: starting a subtask starts
 *     the parent, and adding or reopening work under a finished parent reopens it.
 *
 * @module services/task-store
 */

import { randomUUID } from "node:crypto";
import type Database from "better-sqlite3";
import type { z } from "zod";

import {
  CreateTaskSchema,
  UpdateTaskSchema,
  TaskError,
  TASK_LIST_DEFAULT_LIMIT,
  TASK_LIST_MAX_LIMIT,
  type ListTasksFilter,
  type OpenTaskCounts,
  type Task,
  type TaskDetail,
  type TaskPriority,
  type TaskStatus,
} from "../types/tasks.js";

// ============================================================================
// Public types
// ============================================================================

/** Input for {@link TaskStore.createTask}. `createdBy` is resolved server-side. */
export type CreateTaskParams = z.input<typeof CreateTaskSchema> & {
  /** `user` for the operator, otherwise the creating agent's id. Defaults to `user`. */
  createdBy?: string | undefined;
};

/** Input for {@link TaskStore.updateTask}. */
export type UpdateTaskParams = z.input<typeof UpdateTaskSchema>;

/**
 * Another task whose status moved because of this change: an open subtask completed
 * with its parent, or a parent started/reopened by work under it.
 */
export interface CascadedTask {
  /** The task after the change. */
  task: Task;
  previousStatus: TaskStatus;
}

export interface CreateTaskResult {
  task: Task;
  /** The parent, when adding this subtask started or reopened it. Empty otherwise. */
  cascaded: CascadedTask[];
}

export interface UpdateTaskResult {
  /** The task after the update. */
  task: Task;
  /** The task as it was before the update — lets callers detect what changed. */
  previous: Task;
  /**
   * False when the patch matched the task's current values. Nothing is written in
   * that case (`updatedAt` does not move), so an idempotent retry is not an edit.
   */
  changed: boolean;
  /** Other tasks whose status moved because this one's did. Usually empty. */
  cascaded: CascadedTask[];
}

export interface DeleteTaskResult {
  /** The task that was deleted, as it was just before deletion. */
  task: Task;
  /** Every id removed: the task itself, then any subtasks deleted with it. */
  deletedIds: string[];
}

export interface TaskStoreOptions {
  /** Injectable clock returning an ISO-8601 timestamp. Defaults to the wall clock. */
  now?: () => string;
}

export interface TaskStore {
  /** Create a task. Throws {@link TaskError} `VALIDATION_ERROR` on bad input. */
  createTask(input: CreateTaskParams): CreateTaskResult;
  /** Fetch one task, or null when the id is unknown. Ids are case-insensitive. */
  getTask(id: string): Task | null;
  /** Fetch one task with its subtasks and parent summary, or null when unknown. */
  getTaskDetail(id: string): TaskDetail | null;
  /** List tasks. Defaults to open tasks (everything not done) at every level. */
  listTasks(filter?: ListTasksFilter): Task[];
  /** Update a task. Throws `NOT_FOUND` or `VALIDATION_ERROR`. */
  updateTask(id: string, patch: UpdateTaskParams): UpdateTaskResult;
  /** Delete a task and its subtasks. Throws `NOT_FOUND`. */
  deleteTask(id: string): DeleteTaskResult;
  /** Delete every task in a project. Returns the ids removed, oldest first. */
  deleteProjectTasks(projectId: string): string[];
  /** Open work per project, keyed by project id. Projects with nothing open are absent. */
  countOpenByProject(): Map<string, OpenTaskCounts>;
}

// ============================================================================
// Rows
// ============================================================================

interface TaskRow {
  seq: number;
  id: string;
  project_id: string;
  parent_id: string | null;
  title: string;
  description: string;
  status: string;
  priority: string;
  assignee: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
  subtask_count: number;
  subtask_done_count: number;
}

/** Every read goes through this projection so subtask progress is always present. */
const SELECT_TASK = `
  SELECT
    t.*,
    (SELECT COUNT(*) FROM tasks c WHERE c.parent_id = t.id) AS subtask_count,
    (SELECT COUNT(*) FROM tasks c WHERE c.parent_id = t.id AND c.status = 'done') AS subtask_done_count
  FROM tasks t
`;

/**
 * In-progress work first, then the queue, then finished work. Open tasks sort by
 * priority and then age (oldest first, like a queue); finished tasks sort by most
 * recently completed. `seq` is the final tie-break so the order is always total.
 */
const ORDER_BY = `
  ORDER BY
    CASE t.status WHEN 'in_progress' THEN 0 WHEN 'todo' THEN 1 ELSE 2 END,
    CASE WHEN t.status = 'done' THEN t.completed_at END DESC,
    CASE t.priority WHEN 'high' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END,
    t.seq ASC
`;

function rowToTask(row: TaskRow): Task {
  return {
    id: row.id,
    projectId: row.project_id,
    parentId: row.parent_id,
    title: row.title,
    description: row.description,
    // Safe: both columns carry CHECK constraints limiting them to these unions.
    status: row.status as TaskStatus,
    priority: row.priority as TaskPriority,
    assignee: row.assignee,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    completedAt: row.completed_at,
    subtaskCount: row.subtask_count,
    subtaskDoneCount: row.subtask_done_count,
  };
}

// ============================================================================
// Helpers
// ============================================================================

/**
 * Canonical form of a task id. Ids are `T-<number>`, so upper-casing is lossless
 * and lets a hand-typed `t-12` hit the unique index instead of forcing a scan.
 */
export function normalizeTaskId(raw: string): string {
  return raw.trim().toUpperCase();
}

/** Escape LIKE wildcards so a search term is always matched literally. */
function escapeLike(term: string): string {
  return term.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

function clampLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) return TASK_LIST_DEFAULT_LIMIT;
  return Math.min(TASK_LIST_MAX_LIMIT, Math.max(1, Math.floor(limit)));
}

function validationError(error: z.ZodError): TaskError {
  const first = error.issues[0];
  const where = first && first.path.length > 0 ? `${first.path.join(".")}: ` : "";
  return new TaskError("VALIDATION_ERROR", `${where}${first?.message ?? "Invalid task input"}`);
}

/** How active each status is, for keeping a parent level with its subtasks. */
const ACTIVITY: Record<TaskStatus, number> = { done: 0, todo: 1, in_progress: 2 };

const NESTING_MESSAGE = "Subtasks can only be nested one level deep";

// ============================================================================
// Factory
// ============================================================================

/**
 * Create a TaskStore bound to a better-sqlite3 connection that has had the
 * migrations applied.
 */
export function createTaskStore(db: Database.Database, options: TaskStoreOptions = {}): TaskStore {
  const now = options.now ?? (() => new Date().toISOString());

  const selectById = db.prepare<[string], TaskRow>(`${SELECT_TASK} WHERE t.id = ?`);
  const selectChildren = db.prepare<[string], TaskRow>(
    `${SELECT_TASK} WHERE t.parent_id = ? ${ORDER_BY}`,
  );
  const insertTask = db.prepare(`
    INSERT INTO tasks
      (id, project_id, parent_id, title, description, status, priority, assignee,
       created_by, created_at, updated_at, completed_at)
    VALUES
      (@id, @projectId, @parentId, @title, @description, @status, @priority, @assignee,
       @createdBy, @createdAt, @updatedAt, @completedAt)
  `);
  const assignPublicId = db.prepare("UPDATE tasks SET id = ? WHERE seq = ?");
  const updateRow = db.prepare(`
    UPDATE tasks SET
      parent_id = @parentId,
      title = @title,
      description = @description,
      status = @status,
      priority = @priority,
      assignee = @assignee,
      updated_at = @updatedAt,
      completed_at = @completedAt
    WHERE id = @id
  `);
  const selectOpenChildren = db.prepare<[string], { id: string; status: string }>(
    "SELECT id, status FROM tasks WHERE parent_id = ? AND status != 'done' ORDER BY seq ASC",
  );
  const completeOpenChildren = db.prepare(
    "UPDATE tasks SET status = 'done', completed_at = ?, updated_at = ? WHERE parent_id = ? AND status != 'done'",
  );
  const setStatus = db.prepare(
    "UPDATE tasks SET status = ?, completed_at = NULL, updated_at = ? WHERE id = ?",
  );
  const selectChildIds = db.prepare<[string], { id: string }>(
    "SELECT id FROM tasks WHERE parent_id = ? ORDER BY seq ASC",
  );
  const deleteChildren = db.prepare("DELETE FROM tasks WHERE parent_id = ?");
  const deleteById = db.prepare("DELETE FROM tasks WHERE id = ?");

  function getTask(id: string): Task | null {
    const row = selectById.get(normalizeTaskId(id));
    return row ? rowToTask(row) : null;
  }

  function requireTask(id: string): Task {
    const task = getTask(id);
    if (!task) throw new TaskError("NOT_FOUND", `Task ${normalizeTaskId(id)} not found`);
    return task;
  }

  /**
   * Resolve and vet a prospective parent. Returns its canonical id.
   * `projectId` is the project of the task being placed under it.
   */
  function resolveParent(rawParentId: string, projectId: string): string {
    const parent = getTask(rawParentId);
    if (!parent) {
      throw new TaskError("VALIDATION_ERROR", `Parent task ${normalizeTaskId(rawParentId)} not found`);
    }
    if (parent.projectId !== projectId) {
      throw new TaskError("VALIDATION_ERROR", `Parent task ${parent.id} belongs to a different project`);
    }
    if (parent.parentId !== null) {
      throw new TaskError("VALIDATION_ERROR", `${NESTING_MESSAGE}: ${parent.id} is already a subtask`);
    }
    return parent.id;
  }

  /**
   * Bring a subtask's parent up to the subtask's own level of activity, if the parent
   * is behind. Finishing a subtask never moves the parent: closing a task is a
   * decision, not arithmetic.
   */
  function raiseParent(subtask: Task, timestamp: string): CascadedTask[] {
    if (subtask.parentId === null) return [];
    const parent = requireTask(subtask.parentId);
    if (ACTIVITY[subtask.status] <= ACTIVITY[parent.status]) return [];
    setStatus.run(subtask.status, timestamp, parent.id);
    return [{ task: requireTask(parent.id), previousStatus: parent.status }];
  }

  const createTx = db.transaction((input: CreateTaskParams): CreateTaskResult => {
    const parsed = CreateTaskSchema.safeParse(input);
    if (!parsed.success) throw validationError(parsed.error);
    const data = parsed.data;

    const parentId = data.parentId ? resolveParent(data.parentId, data.projectId) : null;
    const status: TaskStatus = data.status ?? "todo";
    const timestamp = now();

    const info = insertTask.run({
      // Placeholder until the row's autoincrement seq is known; replaced below
      // inside the same transaction, so it is never observable.
      id: `pending-${randomUUID()}`,
      projectId: data.projectId,
      parentId,
      title: data.title,
      description: data.description ?? "",
      status,
      priority: data.priority ?? "normal",
      assignee: data.assignee ?? null,
      createdBy: input.createdBy?.trim() || "user",
      createdAt: timestamp,
      updatedAt: timestamp,
      completedAt: status === "done" ? timestamp : null,
    });

    const seq = Number(info.lastInsertRowid);
    const id = `T-${seq}`;
    assignPublicId.run(id, seq);
    const task = requireTask(id);
    return { task, cascaded: raiseParent(task, timestamp) };
  });

  const updateTx = db.transaction((rawId: string, patch: UpdateTaskParams): UpdateTaskResult => {
    const previous = requireTask(rawId);

    const parsed = UpdateTaskSchema.safeParse(patch);
    if (!parsed.success) throw validationError(parsed.error);
    const data = parsed.data;

    let parentId = previous.parentId;
    if (data.parentId !== undefined) {
      if (data.parentId === null) {
        parentId = null;
      } else {
        if (normalizeTaskId(data.parentId) === previous.id) {
          throw new TaskError("VALIDATION_ERROR", "A task cannot be its own parent");
        }
        if (previous.subtaskCount > 0) {
          throw new TaskError(
            "VALIDATION_ERROR",
            `${NESTING_MESSAGE}: ${previous.id} has subtasks of its own`,
          );
        }
        parentId = resolveParent(data.parentId, previous.projectId);
      }
    }

    const next = {
      parentId,
      title: data.title ?? previous.title,
      description: data.description ?? previous.description,
      status: data.status ?? previous.status,
      priority: data.priority ?? previous.priority,
      assignee: data.assignee !== undefined ? data.assignee : previous.assignee,
    };

    const changed =
      next.parentId !== previous.parentId ||
      next.title !== previous.title ||
      next.description !== previous.description ||
      next.status !== previous.status ||
      next.priority !== previous.priority ||
      next.assignee !== previous.assignee;
    if (!changed) {
      return { task: previous, previous, changed: false, cascaded: [] };
    }

    const timestamp = now();
    const becameDone = next.status === "done" && previous.status !== "done";
    const completedAt =
      next.status !== "done" ? null : becameDone ? timestamp : previous.completedAt;

    updateRow.run({ id: previous.id, ...next, updatedAt: timestamp, completedAt });

    const cascaded: CascadedTask[] = [];
    if (becameDone && previous.subtaskCount > 0) {
      // Finishing a parent finishes the work under it. Read the open subtasks first so
      // the caller learns exactly which ones this update closed, and from what state.
      const openChildren = selectOpenChildren.all(previous.id);
      if (openChildren.length > 0) completeOpenChildren.run(timestamp, timestamp, previous.id);
      for (const child of openChildren) {
        // Safe: the column's CHECK constraint limits it to TaskStatus values.
        cascaded.push({ task: requireTask(child.id), previousStatus: child.status as TaskStatus });
      }
    }
    if (next.status !== previous.status || next.parentId !== previous.parentId) {
      cascaded.push(...raiseParent(requireTask(previous.id), timestamp));
    }

    return { task: requireTask(previous.id), previous, changed: true, cascaded };
  });

  const deleteTx = db.transaction((rawId: string): DeleteTaskResult => {
    const task = requireTask(rawId);
    const childIds = selectChildIds.all(task.id).map((r) => r.id);
    // Explicit rather than relying on ON DELETE CASCADE, which only fires when the
    // connection has `foreign_keys = ON`.
    deleteChildren.run(task.id);
    deleteById.run(task.id);
    return { task, deletedIds: [task.id, ...childIds] };
  });

  const selectProjectIds = db.prepare<[string], { id: string }>(
    "SELECT id FROM tasks WHERE project_id = ? ORDER BY seq ASC",
  );
  const deleteProjectSubtasks = db.prepare(
    "DELETE FROM tasks WHERE project_id = ? AND parent_id IS NOT NULL",
  );
  const deleteProjectRows = db.prepare("DELETE FROM tasks WHERE project_id = ?");

  const deleteProjectTx = db.transaction((projectId: string): string[] => {
    const ids = selectProjectIds.all(projectId).map((r) => r.id);
    if (ids.length === 0) return [];
    // Subtasks first, so the result is the same whether or not the connection
    // enforces foreign keys (and therefore ON DELETE CASCADE).
    deleteProjectSubtasks.run(projectId);
    deleteProjectRows.run(projectId);
    return ids;
  });

  // A parent with open subtasks is represented by them; see OpenTaskCounts.
  const countOpen = db.prepare<[], { project_id: string; todo: number; in_progress: number }>(`
    SELECT t.project_id,
           SUM(t.status = 'todo') AS todo,
           SUM(t.status = 'in_progress') AS in_progress
    FROM tasks t
    WHERE t.status != 'done'
      AND NOT EXISTS (SELECT 1 FROM tasks c WHERE c.parent_id = t.id AND c.status != 'done')
    GROUP BY t.project_id
  `);

  return {
    createTask(input) {
      return createTx(input);
    },

    getTask,

    getTaskDetail(id) {
      const task = getTask(id);
      if (!task) return null;
      const subtasks = selectChildren.all(task.id).map(rowToTask);
      const parentTask = task.parentId ? getTask(task.parentId) : null;
      return {
        ...task,
        subtasks,
        parent: parentTask
          ? { id: parentTask.id, title: parentTask.title, status: parentTask.status }
          : null,
      };
    },

    listTasks(filter = {}) {
      const where: string[] = [];
      const params: (string | number)[] = [];

      if (filter.projectId) {
        where.push("t.project_id = ?");
        params.push(filter.projectId);
      }

      const status = filter.status ?? "open";
      if (status === "open") {
        where.push("t.status != 'done'");
      } else if (status !== "all") {
        where.push("t.status = ?");
        params.push(status);
      }

      if (filter.assignee) {
        where.push("t.assignee = ?");
        params.push(filter.assignee);
      }

      if (filter.parentId === null) {
        where.push("t.parent_id IS NULL");
      } else if (filter.parentId !== undefined) {
        where.push("t.parent_id = ?");
        params.push(normalizeTaskId(filter.parentId));
      }

      const search = filter.search?.trim();
      if (search) {
        const pattern = `%${escapeLike(search)}%`;
        where.push(
          "(t.title LIKE ? ESCAPE '\\' OR t.description LIKE ? ESCAPE '\\' OR t.id LIKE ? ESCAPE '\\')",
        );
        params.push(pattern, pattern, pattern);
      }

      const sql = `${SELECT_TASK} ${where.length > 0 ? `WHERE ${where.join(" AND ")}` : ""} ${ORDER_BY} LIMIT ?`;
      params.push(clampLimit(filter.limit));

      return db.prepare<(string | number)[], TaskRow>(sql).all(...params).map(rowToTask);
    },

    updateTask(id, patch) {
      return updateTx(id, patch);
    },

    deleteTask(id) {
      return deleteTx(id);
    },

    deleteProjectTasks(projectId) {
      return deleteProjectTx(projectId);
    },

    countOpenByProject() {
      const rows = countOpen.all();
      return new Map(rows.map((r) => [r.project_id, { todo: r.todo, inProgress: r.in_progress }]));
    },
  };
}
