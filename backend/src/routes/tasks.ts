/**
 * Tasks REST routes — thin HTTP adapters over TaskService.
 *
 *   GET    /api/tasks        — list tasks (open ones by default)
 *   POST   /api/tasks        — create a task
 *   GET    /api/tasks/:id    — one task with its subtasks
 *   PATCH  /api/tasks/:id    — update a task
 *   DELETE /api/tasks/:id    — delete a task and its subtasks
 *
 * Requests here come from the dashboard, so every change is attributed to the
 * operator. Agents make changes through the MCP tools, where identity is resolved
 * from the session.
 */

import { Router, type Response } from "express";
import { z } from "zod";

import { OPERATOR_ACTOR, type TaskService } from "../services/task-service.js";
import {
  CreateTaskSchema,
  TaskError,
  TaskStatusFilterSchema,
  UpdateTaskSchema,
  TASK_LIST_MAX_LIMIT,
} from "../types/tasks.js";
import { internalError, notFound, success, validationError } from "../utils/responses.js";

// ============================================================================
// Query schema
// ============================================================================

const ListTasksQuerySchema = z.object({
  projectId: z.string().min(1).optional(),
  status: TaskStatusFilterSchema.optional(),
  assignee: z.string().min(1).optional(),
  /** A task id for that task's subtasks, or `none` for top-level tasks only. */
  parentId: z.string().min(1).optional(),
  /** Case-insensitive match on title, description and id. */
  q: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(TASK_LIST_MAX_LIMIT).optional(),
});

/** Query value that means "top-level tasks only" — a URL cannot carry a null. */
const TOP_LEVEL = "none";

// ============================================================================
// Error mapping
// ============================================================================

function sendError(res: Response, err: unknown, id?: string): Response {
  if (err instanceof TaskError) {
    return err.code === "NOT_FOUND"
      ? res.status(404).json(notFound("Task", id))
      : res.status(400).json(validationError(err.message));
  }
  return res.status(500).json(internalError("Task operation failed", String(err)));
}

function issuesText(error: z.ZodError): string {
  return error.issues
    .map((issue) => (issue.path.length > 0 ? `${issue.path.join(".")}: ${issue.message}` : issue.message))
    .join("; ");
}

// ============================================================================
// Router factory
// ============================================================================

/** Create the tasks router bound to the given TaskService. */
export function createTasksRouter(service: TaskService): Router {
  const router = Router();

  router.get("/", (req, res) => {
    const parsed = ListTasksQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return res.status(400).json(validationError("Invalid query parameters", issuesText(parsed.error)));
    }
    const { projectId, status, assignee, parentId, q, limit } = parsed.data;

    const tasks = service.listTasks({
      projectId,
      status,
      assignee,
      parentId: parentId === TOP_LEVEL ? null : parentId,
      search: q,
      limit,
    });
    return res.json(success({ tasks, total: tasks.length }));
  });

  router.post("/", (req, res) => {
    const parsed = CreateTaskSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json(validationError(issuesText(parsed.error)));
    }
    try {
      const task = service.createTask(parsed.data, OPERATOR_ACTOR);
      return res.status(201).json(success({ task }));
    } catch (err) {
      return sendError(res, err);
    }
  });

  router.get("/:id", (req, res) => {
    const task = service.getTask(req.params.id);
    if (!task) return res.status(404).json(notFound("Task", req.params.id));
    return res.json(success({ task }));
  });

  router.patch("/:id", (req, res) => {
    const { id } = req.params;
    const parsed = UpdateTaskSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json(validationError(issuesText(parsed.error)));
    }
    try {
      const { task, cascaded } = service.updateTask(id, parsed.data, OPERATOR_ACTOR);
      return res.json(success({ task, cascaded: cascaded.map((c) => c.task) }));
    } catch (err) {
      return sendError(res, err, id);
    }
  });

  router.delete("/:id", (req, res) => {
    const { id } = req.params;
    try {
      const { task, deletedIds } = service.deleteTask(id, OPERATOR_ACTOR);
      return res.json(success({ id: task.id, deletedIds }));
    } catch (err) {
      return sendError(res, err, id);
    }
  });

  return router;
}
