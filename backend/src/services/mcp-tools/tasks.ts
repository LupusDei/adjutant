/**
 * MCP task tools: create_task, update_task, complete_task, list_tasks, get_task.
 *
 * Thin adapters over TaskService, which owns every side effect (dashboard updates,
 * timeline, assignment notifications). Two things are resolved here and never taken
 * from the caller's arguments:
 *
 *   - identity — who is making the change, from the MCP session;
 *   - project  — the session's own project, unless `projectId` overrides it.
 *
 * Task ids (`T-12`) are global, so only creating and listing need a project.
 *
 * Results are compact JSON with empty fields left out, because every byte lands in
 * an agent's context window.
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import { getAgentBySession, resolveToolProjectContext } from "../mcp-server.js";
import type { TaskService } from "../task-service.js";
import type { CascadedTask } from "../task-store.js";
import {
  TASK_LIST_MAX_LIMIT,
  TASK_TITLE_MAX,
  TaskPrioritySchema,
  TaskStatusFilterSchema,
  TaskStatusSchema,
  type Task,
} from "../../types/tasks.js";
import { logInfo } from "../../utils/index.js";

// ============================================================================
// Results
// ============================================================================

interface ToolResult {
  [key: string]: unknown;
  content: { type: "text"; text: string }[];
  isError?: boolean;
}

function ok(payload: unknown): ToolResult {
  return { content: [{ type: "text", text: JSON.stringify(payload) }] };
}

function fail(message: string): ToolResult {
  return { content: [{ type: "text", text: JSON.stringify({ error: message }) }], isError: true };
}

interface SummaryOptions {
  /** Include projectId — for results that can span projects. */
  withProject?: boolean;
  /** Leave out parentId — for subtasks already nested under their parent. */
  nested?: boolean;
}

/** One-line view of a task. Null/empty fields are omitted. */
function summarize(task: Task, options: SummaryOptions = {}): Record<string, unknown> {
  return {
    id: task.id,
    title: task.title,
    status: task.status,
    priority: task.priority,
    ...(task.assignee !== null ? { assignee: task.assignee } : {}),
    ...(task.parentId !== null && !options.nested ? { parentId: task.parentId } : {}),
    ...(task.subtaskCount > 0 ? { subtasks: `${task.subtaskDoneCount}/${task.subtaskCount}` } : {}),
    ...(options.withProject ? { projectId: task.projectId } : {}),
  };
}

/** The subtasks an update completed, if any. A parent it merely started is not one. */
function completedSubtasks(cascaded: CascadedTask[]): { completedSubtasks?: string[] } {
  const ids = cascaded.filter((c) => c.task.status === "done").map((c) => c.task.id);
  return ids.length > 0 ? { completedSubtasks: ids } : {};
}

// ============================================================================
// Argument conventions
// ============================================================================

const ME = "me";
const NO_PARENT = "none";

const DEFAULT_LIST_LIMIT = 50;

const NO_IDENTITY = "Unknown session — cannot resolve agent identity";
const NO_PROJECT =
  "No project context for this session. Pass an explicit projectId (see list_agents / get_project_state).";

interface Extra {
  sessionId?: string | undefined;
}

function callerId(extra: Extra): string | undefined {
  return extra.sessionId ? getAgentBySession(extra.sessionId) : undefined;
}

/** `me` → the calling agent; an empty string → unassigned; anything else as given. */
function resolveAssignee(assignee: string, agentId: string): string | null {
  const name = assignee.trim();
  if (name.length === 0) return null;
  return name.toLowerCase() === ME ? agentId : name;
}

// ============================================================================
// Registration
// ============================================================================

export function registerTaskTools(server: McpServer, taskService: TaskService): void {
  // --------------------------------------------------------------------------
  // create_task
  // --------------------------------------------------------------------------
  server.registerTool(
    "create_task",
    {
      description: "Create a task in Adjutant's task tracker. Use parentId to break a task into subtasks (one level only).",
      inputSchema: {
        title: z.string().min(1).max(TASK_TITLE_MAX).describe("Short, specific title"),
        description: z.string().optional().describe("Details, context, acceptance criteria (markdown)"),
        priority: TaskPrioritySchema.optional().describe("Defaults to normal"),
        status: TaskStatusSchema.optional().describe("Defaults to todo; use in_progress if you are starting it now"),
        assignee: z.string().optional().describe("Agent name, or 'me' to take it yourself"),
        parentId: z.string().optional().describe("Parent task id (e.g. T-12) to make this a subtask"),
        projectId: z.string().optional().describe("Project UUID. Defaults to your session's project"),
      },
    },
    async ({ title, description, priority, status, assignee, parentId, projectId }, extra) => {
      const agentId = callerId(extra);
      if (!agentId) return fail(NO_IDENTITY);
      const project = resolveToolProjectContext(projectId, extra.sessionId);
      if (!project) return fail(NO_PROJECT);

      try {
        const task = taskService.createTask(
          {
            projectId: project.projectId,
            title,
            description,
            priority,
            status,
            assignee: assignee === undefined ? undefined : resolveAssignee(assignee, agentId),
            parentId,
          },
          agentId,
        );
        logInfo("MCP create_task", { agentId, taskId: task.id, projectId: task.projectId });
        return ok(summarize(task, { withProject: true }));
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }
    },
  );

  // --------------------------------------------------------------------------
  // update_task
  // --------------------------------------------------------------------------
  server.registerTool(
    "update_task",
    {
      description: "Change a task's status, assignee, priority, title, description or parent. Only the fields you pass change.",
      inputSchema: {
        id: z.string().min(1).describe("Task id, e.g. T-12"),
        status: TaskStatusSchema.optional().describe("Set to in_progress when you start work"),
        assignee: z.string().optional().describe("Agent name, 'me' to claim it, or '' to unassign"),
        priority: TaskPrioritySchema.optional(),
        title: z.string().min(1).max(TASK_TITLE_MAX).optional(),
        description: z.string().optional().describe("Replaces the existing description"),
        parentId: z.string().optional().describe("Move under this task, or 'none' for top level"),
      },
    },
    async ({ id, status, assignee, priority, title, description, parentId }, extra) => {
      const agentId = callerId(extra);
      if (!agentId) return fail(NO_IDENTITY);

      try {
        const { task, cascaded } = taskService.updateTask(
          id,
          {
            status,
            priority,
            title,
            description,
            assignee: assignee === undefined ? undefined : resolveAssignee(assignee, agentId),
            parentId: parentId?.trim().toLowerCase() === NO_PARENT ? null : parentId,
          },
          agentId,
        );
        logInfo("MCP update_task", { agentId, taskId: task.id, status: task.status });
        return ok({ ...summarize(task), ...completedSubtasks(cascaded) });
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }
    },
  );

  // --------------------------------------------------------------------------
  // complete_task
  // --------------------------------------------------------------------------
  server.registerTool(
    "complete_task",
    {
      description: "Mark a task done. Any open subtasks are completed with it.",
      inputSchema: { id: z.string().min(1).describe("Task id, e.g. T-12") },
    },
    async ({ id }, extra) => {
      const agentId = callerId(extra);
      if (!agentId) return fail(NO_IDENTITY);

      try {
        const { task, cascaded } = taskService.updateTask(id, { status: "done" }, agentId);
        logInfo("MCP complete_task", { agentId, taskId: task.id });
        return ok({ ...summarize(task), ...completedSubtasks(cascaded) });
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }
    },
  );

  // --------------------------------------------------------------------------
  // list_tasks
  // --------------------------------------------------------------------------
  server.registerTool(
    "list_tasks",
    {
      description: "List tasks in your project: in-progress first, then by priority. Defaults to open tasks. Use get_task for a description.",
      inputSchema: {
        status: TaskStatusFilterSchema.optional().describe("Defaults to open (todo + in_progress)"),
        assignee: z.string().optional().describe("Agent name, or 'me' for your own tasks"),
        parentId: z.string().optional().describe("Only this task's subtasks, or 'none' for top-level tasks only"),
        search: z.string().optional().describe("Match text in the title, description or id"),
        limit: z.number().int().min(1).max(TASK_LIST_MAX_LIMIT).optional().describe(`Defaults to ${DEFAULT_LIST_LIMIT}`),
        projectId: z.string().optional().describe("Project UUID. Defaults to your session's project"),
        allProjects: z.boolean().optional().describe("List across every project instead of one"),
      },
    },
    async ({ status, assignee, parentId, search, limit, projectId, allProjects }, extra) => {
      const project = allProjects ? undefined : resolveToolProjectContext(projectId, extra.sessionId);
      if (!allProjects && !project) return fail(NO_PROJECT);

      let assigneeFilter = assignee?.trim();
      if (assigneeFilter?.toLowerCase() === ME) {
        assigneeFilter = callerId(extra);
        if (!assigneeFilter) return fail(NO_IDENTITY);
      }

      const tasks = taskService.listTasks({
        projectId: project?.projectId,
        status,
        assignee: assigneeFilter,
        parentId: parentId?.trim().toLowerCase() === NO_PARENT ? null : parentId,
        search,
        limit: limit ?? DEFAULT_LIST_LIMIT,
      });
      return ok({
        total: tasks.length,
        tasks: tasks.map((task) => summarize(task, { withProject: allProjects === true })),
      });
    },
  );

  // --------------------------------------------------------------------------
  // get_task
  // --------------------------------------------------------------------------
  server.registerTool(
    "get_task",
    {
      description: "Get one task in full: description, subtasks, parent, and who created it.",
      inputSchema: { id: z.string().min(1).describe("Task id, e.g. T-12") },
    },
    async ({ id }) => {
      const task = taskService.getTask(id);
      if (!task) return fail(`Task ${id.trim().toUpperCase()} not found`);
      return ok({
        ...summarize(task, { withProject: true }),
        ...(task.description ? { description: task.description } : {}),
        ...(task.parent ? { parent: task.parent } : {}),
        ...(task.subtasks.length > 0
          ? { subtasks: task.subtasks.map((t) => summarize(t, { nested: true })) }
          : {}),
        createdBy: task.createdBy,
        createdAt: task.createdAt,
        updatedAt: task.updatedAt,
        ...(task.completedAt ? { completedAt: task.completedAt } : {}),
      });
    },
  );
}
