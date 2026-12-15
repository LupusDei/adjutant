/**
 * TaskService — the single orchestration point for the task tracker.
 *
 * REST routes, MCP tools, and the Bridge all call this service; none of them touch
 * the store, the WebSocket server, or the timeline directly. That is what keeps a
 * task changed from a phone indistinguishable from one changed by an agent.
 *
 * Every successful change fans out three ways:
 *
 *   1. WebSocket  `task:created` / `task:updated` (full task) / `task:deleted` (ids)
 *   2. Timeline   `task_created` / `task_updated` / `task_completed` / `task_deleted`
 *   3. EventBus   `task:*`, which drives SSE, the coordinator, and assignment DMs
 *
 * The fan-out is best-effort and happens after the write has committed: a dead
 * socket or a failing timeline insert never undoes or fails a task change. An
 * update that changes nothing fans out nothing.
 *
 * @module services/task-service
 */

import { getEventBus, type TaskEvent } from "./event-bus.js";
import type { EventStore, InsertEventInput } from "./event-store.js";
import type {
  CascadedTask,
  CreateTaskParams,
  DeleteTaskResult,
  TaskStore,
  UpdateTaskParams,
  UpdateTaskResult,
} from "./task-store.js";
// Type-only import: no runtime cycle with ws-server.
import type { WsServerMessage } from "./ws-server.js";
import {
  TaskError,
  type ListTasksFilter,
  type OpenTaskCounts,
  type Task,
  type TaskDetail,
} from "../types/tasks.js";
import { logWarn } from "../utils/index.js";

// ============================================================================
// Interface
// ============================================================================

/** The operator's actor id — used whenever a change is not made by an agent. */
export const OPERATOR_ACTOR = "user";

export interface TaskService {
  /** Create a task. `actor` is who is creating it (`user` or an agent id). */
  createTask(input: Omit<CreateTaskParams, "createdBy">, actor?: string): Task;
  /** One task with its subtasks and parent summary, or null when unknown. */
  getTask(id: string): TaskDetail | null;
  /** List tasks. Defaults to open tasks across all projects. */
  listTasks(filter?: ListTasksFilter): Task[];
  /**
   * Update a task. Completing a parent completes its open subtasks; starting or
   * reopening a subtask brings its parent along.
   */
  updateTask(id: string, patch: UpdateTaskParams, actor?: string): UpdateTaskResult;
  /** Delete a task and its subtasks. */
  deleteTask(id: string, actor?: string): DeleteTaskResult;
  /** Delete every task belonging to a project being removed. Returns the count. */
  deleteProjectTasks(projectId: string): number;
  /** Open work per project. Projects with nothing open are absent. */
  countOpenByProject(): Map<string, OpenTaskCounts>;
}

export interface TaskServiceDeps {
  taskStore: TaskStore;
  wsBroadcast: (msg: WsServerMessage) => void;
  /** Timeline persistence. Omit to run without a timeline. */
  eventStore?: Pick<EventStore, "insertEvent"> | undefined;
  /**
   * Guards `createTask` against a mistyped project id. Without it, a typo would
   * create a task no project view ever shows.
   */
  projectExists?: ((projectId: string) => boolean) | undefined;
}

// ============================================================================
// Change description
// ============================================================================

const STATUS_WORDS: Record<Task["status"], string> = {
  todo: "to do",
  in_progress: "in progress",
  done: "done",
};

/** Short, human-readable list of what an update changed, for the timeline. */
export function describeTaskChanges(previous: Task, task: Task): string {
  const parts: string[] = [];
  if (task.status !== previous.status) {
    parts.push(`${STATUS_WORDS[previous.status]} → ${STATUS_WORDS[task.status]}`);
  }
  if (task.assignee !== previous.assignee) {
    parts.push(task.assignee ? `assigned to ${task.assignee}` : "unassigned");
  }
  if (task.priority !== previous.priority) {
    parts.push(`priority ${previous.priority} → ${task.priority}`);
  }
  if (task.title !== previous.title) parts.push("renamed");
  if (task.description !== previous.description) parts.push("description edited");
  if (task.parentId !== previous.parentId) {
    parts.push(task.parentId ? `moved under ${task.parentId}` : "moved to top level");
  }
  return parts.join(", ");
}

// ============================================================================
// Factory
// ============================================================================

export function createTaskService(deps: TaskServiceDeps): TaskService {
  const { taskStore, eventStore, projectExists } = deps;

  /** Run one side effect; the change it describes has already been committed. */
  function bestEffort(what: string, taskId: string, run: () => void): void {
    try {
      run();
    } catch (err) {
      logWarn(`task-service: ${what} failed`, { taskId, error: String(err) });
    }
  }

  function broadcast(msg: WsServerMessage, taskId: string): void {
    bestEffort("broadcast", taskId, () => { deps.wsBroadcast(msg); });
  }

  function broadcastTask(type: "task:created" | "task:updated", task: Task): void {
    broadcast({ type, projectId: task.projectId, task }, task.id);
  }

  function logEvent(input: InsertEventInput & { taskId: string }): void {
    if (!eventStore) return;
    bestEffort("timeline write", input.taskId, () => { eventStore.insertEvent(input); });
  }

  function busPayload(task: Task, actor: string): TaskEvent {
    return {
      id: task.id,
      projectId: task.projectId,
      parentId: task.parentId,
      title: task.title,
      status: task.status,
      priority: task.priority,
      assignee: task.assignee,
      actor,
      at: task.updatedAt,
    };
  }

  /** Emit the bus events for one updated task. */
  function emitUpdated(task: Task, previousStatus: string, previousAssignee: string | null, actor: string): void {
    bestEffort("bus event", task.id, () => {
      const bus = getEventBus();
      const payload = busPayload(task, actor);
      bus.emit("task:updated", { ...payload, previousStatus, previousAssignee });
      if (task.status === "done" && previousStatus !== "done") {
        bus.emit("task:completed", payload);
      }
      if (task.assignee !== null && task.assignee !== previousAssignee) {
        bus.emit("task:assigned", { ...payload, assignee: task.assignee });
      }
    });
  }

  /** Fan out the tasks a change moved along with it. A cascade only touches status. */
  function emitCascade(cascaded: CascadedTask[], actor: string): void {
    for (const { task, previousStatus } of cascaded) {
      emitUpdated(task, previousStatus, task.assignee, actor);
    }
  }

  return {
    createTask(input, actor = OPERATOR_ACTOR) {
      if (projectExists && !projectExists(input.projectId)) {
        throw new TaskError("VALIDATION_ERROR", `Unknown project: ${input.projectId}`);
      }

      const { task, cascaded } = taskStore.createTask({ ...input, createdBy: actor });

      broadcastTask("task:created", task);
      for (const moved of cascaded) broadcastTask("task:updated", moved.task);
      logEvent({
        eventType: "task_created",
        agentId: actor,
        action: `Created ${task.id}: ${task.title}`,
        detail: {
          projectId: task.projectId,
          title: task.title,
          status: task.status,
          priority: task.priority,
          assignee: task.assignee,
          parentId: task.parentId,
        },
        taskId: task.id,
      });
      bestEffort("bus event", task.id, () => {
        const bus = getEventBus();
        const payload = busPayload(task, actor);
        bus.emit("task:created", payload);
        if (task.assignee !== null) {
          bus.emit("task:assigned", { ...payload, assignee: task.assignee });
        }
      });
      emitCascade(cascaded, actor);

      return task;
    },

    getTask(id) {
      return taskStore.getTaskDetail(id);
    },

    listTasks(filter) {
      return taskStore.listTasks(filter);
    },

    updateTask(id, patch, actor = OPERATOR_ACTOR) {
      const result = taskStore.updateTask(id, patch);
      const { task, previous, changed, cascaded } = result;
      if (!changed) return result;

      broadcastTask("task:updated", task);
      for (const moved of cascaded) broadcastTask("task:updated", moved.task);

      const completed = task.status === "done" && previous.status !== "done";
      const reopened = previous.status === "done" && task.status !== "done";
      logEvent({
        eventType: completed ? "task_completed" : "task_updated",
        agentId: actor,
        action: completed
          ? `Completed ${task.id}: ${task.title}`
          : reopened
            ? `Reopened ${task.id}: ${task.title}`
            : `Updated ${task.id}: ${describeTaskChanges(previous, task)}`,
        detail: {
          projectId: task.projectId,
          title: task.title,
          status: task.status,
          previousStatus: previous.status,
          assignee: task.assignee,
          ...(cascaded.length > 0 ? { cascaded: cascaded.map((c) => c.task.id) } : {}),
        },
        taskId: task.id,
      });

      emitUpdated(task, previous.status, previous.assignee, actor);
      emitCascade(cascaded, actor);

      return result;
    },

    deleteTask(id, actor = OPERATOR_ACTOR) {
      const result = taskStore.deleteTask(id);
      const { task, deletedIds } = result;

      broadcast({ type: "task:deleted", projectId: task.projectId, taskIds: deletedIds }, task.id);
      logEvent({
        eventType: "task_deleted",
        agentId: actor,
        action: `Deleted ${task.id}: ${task.title}`,
        detail: { projectId: task.projectId, title: task.title, deletedIds },
        taskId: task.id,
      });
      bestEffort("bus event", task.id, () => {
        getEventBus().emit("task:deleted", {
          id: task.id,
          projectId: task.projectId,
          title: task.title,
          actor,
          at: new Date().toISOString(),
          deletedIds,
        });
      });

      return result;
    },

    deleteProjectTasks(projectId) {
      const deletedIds = taskStore.deleteProjectTasks(projectId);
      if (deletedIds.length > 0) {
        broadcast({ type: "task:deleted", projectId, taskIds: deletedIds }, projectId);
      }
      return deletedIds.length;
    },

    countOpenByProject() {
      return taskStore.countOpenByProject();
    },
  };
}
