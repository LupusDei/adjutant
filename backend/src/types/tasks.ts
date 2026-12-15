/**
 * Types + Zod schemas for Adjutant's built-in task tracker.
 *
 * A task is deliberately small: a title, a status, a priority, an optional
 * assignee, and an optional parent. One level of subtasks is the only
 * hierarchy — there are no epics, no dependency graph, and no issue types.
 *
 * These schemas are the single source of truth for the REST and MCP
 * boundaries; web and iOS mirror the `Task` shape exactly.
 *
 * @module types/tasks
 */
import { z } from "zod";

// ============================================================================
// Enums
// ============================================================================

export const TaskStatusSchema = z.enum(["todo", "in_progress", "done"]);
export type TaskStatus = z.infer<typeof TaskStatusSchema>;

export const TaskPrioritySchema = z.enum(["high", "normal", "low"]);
export type TaskPriority = z.infer<typeof TaskPrioritySchema>;

/**
 * Status filter accepted by list endpoints. `open` is every task that is not
 * done (`todo` + `in_progress`); `all` disables the filter.
 */
export const TaskStatusFilterSchema = z.enum(["todo", "in_progress", "done", "open", "all"]);
export type TaskStatusFilter = z.infer<typeof TaskStatusFilterSchema>;

// ============================================================================
// Limits
// ============================================================================

export const TASK_TITLE_MAX = 300;
export const TASK_DESCRIPTION_MAX = 20_000;
export const TASK_LIST_DEFAULT_LIMIT = 500;
export const TASK_LIST_MAX_LIMIT = 2_000;

// ============================================================================
// Task
// ============================================================================

/**
 * A task as returned by every read path.
 *
 * `subtaskCount` / `subtaskDoneCount` are computed on read, so a parent row can
 * render its progress ("3/7") without a second request. Both are 0 for a task
 * that has no subtasks, and always 0 for a subtask (one level only).
 */
export interface Task {
  /** Human-friendly id, e.g. `T-42`. Global across projects; never reused. */
  id: string;
  /** Owning project (UUID). */
  projectId: string;
  /** Parent task id, or null for a top-level task. */
  parentId: string | null;
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  /** Agent (or person) the task is assigned to, or null when unassigned. */
  assignee: string | null;
  /** Who created it: `user` for the operator, otherwise an agent id. */
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  /** Set when the task moves to `done`; cleared if it is reopened. */
  completedAt: string | null;
  subtaskCount: number;
  subtaskDoneCount: number;
}

/** A single task plus the things a detail screen needs alongside it. */
export interface TaskDetail extends Task {
  /** Direct subtasks, in list order. Empty for a subtask. */
  subtasks: Task[];
  /** The parent task, when this is a subtask. */
  parent: Pick<Task, "id" | "title" | "status"> | null;
}

// ============================================================================
// Inputs
// ============================================================================

const titleSchema = z
  .string()
  .trim()
  .min(1, "title is required")
  .max(TASK_TITLE_MAX, `title must be ${TASK_TITLE_MAX} characters or fewer`);

const descriptionSchema = z
  .string()
  .max(TASK_DESCRIPTION_MAX, `description must be ${TASK_DESCRIPTION_MAX} characters or fewer`);

/** Empty / whitespace-only assignee means "unassigned". */
const assigneeSchema = z
  .string()
  .trim()
  .max(200)
  .nullable()
  .transform((v) => (v === null || v.length === 0 ? null : v));

export const CreateTaskSchema = z.object({
  projectId: z.string().trim().min(1, "projectId is required"),
  title: titleSchema,
  description: descriptionSchema.optional(),
  status: TaskStatusSchema.optional(),
  priority: TaskPrioritySchema.optional(),
  assignee: assigneeSchema.optional(),
  parentId: z.string().trim().min(1).nullable().optional(),
});
export type CreateTaskInput = z.infer<typeof CreateTaskSchema>;

export const UpdateTaskSchema = z
  .object({
    title: titleSchema.optional(),
    description: descriptionSchema.optional(),
    status: TaskStatusSchema.optional(),
    priority: TaskPrioritySchema.optional(),
    assignee: assigneeSchema.optional(),
    parentId: z.string().trim().min(1).nullable().optional(),
  })
  .refine((patch) => Object.values(patch).some((v) => v !== undefined), {
    message: "At least one field is required",
  });
export type UpdateTaskInput = z.infer<typeof UpdateTaskSchema>;

/** Filter for listing tasks. Every field is optional. */
export interface ListTasksFilter {
  projectId?: string | undefined;
  /** Defaults to `open` (everything not done). */
  status?: TaskStatusFilter | undefined;
  assignee?: string | undefined;
  /**
   * `undefined` → tasks at every level; `null` → top-level tasks only;
   * a task id → that task's subtasks.
   */
  parentId?: string | null | undefined;
  /** Case-insensitive substring match on title, description, and id. */
  search?: string | undefined;
  limit?: number | undefined;
}

/**
 * Open work in one project. A task with open subtasks is represented by those
 * subtasks rather than counted alongside them, so nothing is counted twice.
 */
export interface OpenTaskCounts {
  todo: number;
  inProgress: number;
}

// ============================================================================
// Errors
// ============================================================================

export type TaskErrorCode = "NOT_FOUND" | "VALIDATION_ERROR";

/**
 * Raised by the task store/service for expected failures. `code` lets the REST
 * and MCP adapters map it to the right status without string-matching.
 */
export class TaskError extends Error {
  readonly code: TaskErrorCode;

  constructor(code: TaskErrorCode, message: string) {
    super(message);
    this.name = "TaskError";
    this.code = code;
  }
}
