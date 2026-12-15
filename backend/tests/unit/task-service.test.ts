/**
 * Tests for TaskService — the single orchestration point for the task tracker.
 *
 * The store is real (in-memory SQLite + real migrations); only the outward
 * side-effect seams are faked: the WebSocket broadcast and the timeline store.
 * The EventBus is the real singleton, reset per test.
 *
 * What these tests pin down is the contract every client depends on: which
 * events fire for which change, and — just as important — that nothing fires
 * when an operation fails or changes nothing.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import Database from "better-sqlite3";

import { runMigrations } from "../../src/services/database.js";
import { createTaskStore, type TaskStore } from "../../src/services/task-store.js";
import { createTaskService, type TaskService } from "../../src/services/task-service.js";
import { getEventBus, resetEventBus, type EventName } from "../../src/services/event-bus.js";
import type { InsertEventInput } from "../../src/services/event-store.js";
import type { WsServerMessage } from "../../src/services/ws-server.js";
import { TaskError } from "../../src/types/tasks.js";

const PROJECT_A = "11111111-aaaa-4aaa-8aaa-111111111111";
const PROJECT_B = "22222222-bbbb-4bbb-8bbb-222222222222";

let db: Database.Database;
let store: TaskStore;
let service: TaskService;
let clock: number;
let broadcasts: WsServerMessage[];
let timeline: InsertEventInput[];
let busEvents: { name: EventName; data: Record<string, unknown> }[];

function tick(): string {
  clock += 1000;
  return new Date(clock).toISOString();
}

function build(overrides: Partial<Parameters<typeof createTaskService>[0]> = {}): TaskService {
  return createTaskService({
    taskStore: store,
    wsBroadcast: (msg) => {
      broadcasts.push(msg);
    },
    eventStore: {
      insertEvent: (input) => {
        timeline.push(input);
        return {
          id: `evt-${timeline.length}`,
          eventType: input.eventType as never,
          agentId: input.agentId,
          action: input.action,
          detail: input.detail ?? null,
          taskId: input.taskId ?? null,
          messageId: null,
          createdAt: new Date(clock).toISOString(),
        };
      },
    },
    ...overrides,
  });
}

function busNames(): EventName[] {
  return busEvents.map((e) => e.name);
}

function expectTaskError(fn: () => unknown, code: TaskError["code"]): void {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(TaskError);
    expect((err as TaskError).code).toBe(code);
    return;
  }
  throw new Error(`expected a TaskError(${code}) but nothing was thrown`);
}

/** Forget everything recorded so far, so a test asserts only on its own action. */
function clearRecorded(): void {
  broadcasts.length = 0;
  timeline.length = 0;
  busEvents.length = 0;
}

beforeEach(() => {
  db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  runMigrations(db);
  clock = Date.parse("2026-12-15T00:00:00.000Z");
  store = createTaskStore(db, { now: tick });

  broadcasts = [];
  timeline = [];
  busEvents = [];

  resetEventBus();
  getEventBus().onAny((name, data) => {
    busEvents.push({ name, data: data as Record<string, unknown> });
  });

  service = build();
});

afterEach(() => {
  db.close();
  resetEventBus();
});

// ============================================================================
// createTask
// ============================================================================

describe("TaskService.createTask", () => {
  it("should persist the task and attribute it to the actor", () => {
    const task = service.createTask({ projectId: PROJECT_A, title: "Ship it" }, "raynor");

    expect(task.id).toBe("T-1");
    expect(task.createdBy).toBe("raynor");
    expect(store.getTask("T-1")).toEqual(task);
  });

  it("should attribute the task to the operator when no actor is given", () => {
    expect(service.createTask({ projectId: PROJECT_A, title: "Mine" }).createdBy).toBe("user");
  });

  it("should broadcast task:created carrying the full task", () => {
    const task = service.createTask({ projectId: PROJECT_A, title: "Ship it" });

    expect(broadcasts).toEqual([{ type: "task:created", projectId: PROJECT_A, task }]);
  });

  it("should record a task_created timeline event for the actor", () => {
    const task = service.createTask({ projectId: PROJECT_A, title: "Ship it" }, "raynor");

    expect(timeline).toHaveLength(1);
    expect(timeline[0]).toMatchObject({
      eventType: "task_created",
      agentId: "raynor",
      action: "Created T-1: Ship it",
      taskId: task.id,
    });
    expect(timeline[0]?.detail).toMatchObject({ projectId: PROJECT_A, status: "todo" });
  });

  it("should emit task:created on the bus", () => {
    service.createTask({ projectId: PROJECT_A, title: "Ship it", priority: "high" }, "raynor");

    expect(busNames()).toEqual(["task:created"]);
    expect(busEvents[0]?.data).toMatchObject({
      id: "T-1",
      projectId: PROJECT_A,
      title: "Ship it",
      status: "todo",
      priority: "high",
      assignee: null,
      actor: "raynor",
    });
  });

  it("should also emit task:assigned when the task is created with an assignee", () => {
    service.createTask({ projectId: PROJECT_A, title: "Yours", assignee: "kerrigan" });

    expect(busNames()).toEqual(["task:created", "task:assigned"]);
    expect(busEvents[1]?.data).toMatchObject({ id: "T-1", assignee: "kerrigan", actor: "user" });
  });

  it("should tell clients the parent reopened when a subtask is added to a finished task", () => {
    const parent = service.createTask({ projectId: PROJECT_A, title: "Parent", status: "done" });
    clearRecorded();

    const child = service.createTask({ projectId: PROJECT_A, title: "One more", parentId: parent.id });

    expect(broadcasts.map((m) => [m.type, m.task?.id, m.task?.status])).toEqual([
      ["task:created", child.id, "todo"],
      ["task:updated", parent.id, "todo"],
    ]);
    // The new subtask is already in the count the parent row renders.
    expect(broadcasts[1]?.task?.subtaskCount).toBe(1);
    expect(busNames()).toEqual(["task:created", "task:updated"]);
  });

  it("should reject a project that is not registered and leave no trace", () => {
    service = build({ projectExists: (id) => id === PROJECT_A });

    expectTaskError(() => service.createTask({ projectId: PROJECT_B, title: "Orphan" }), "VALIDATION_ERROR");

    expect(store.listTasks({ status: "all" })).toEqual([]);
    expect(broadcasts).toEqual([]);
    expect(timeline).toEqual([]);
    expect(busEvents).toEqual([]);
  });

  it("should fire no side effects when the store rejects the input", () => {
    expectTaskError(() => service.createTask({ projectId: PROJECT_A, title: "   " }), "VALIDATION_ERROR");

    expect(broadcasts).toEqual([]);
    expect(timeline).toEqual([]);
    expect(busEvents).toEqual([]);
  });

  it("should still create the task when the timeline write fails", () => {
    service = build({
      eventStore: {
        insertEvent: () => {
          throw new Error("disk full");
        },
      },
    });

    const task = service.createTask({ projectId: PROJECT_A, title: "Resilient" });

    // The timeline is a log of the change, not part of it.
    expect(store.getTask(task.id)).toEqual(task);
    expect(broadcasts).toHaveLength(1);
  });
});

// ============================================================================
// getTask / listTasks / countByProject
// ============================================================================

describe("TaskService.getTask", () => {
  it("should return the task with its subtasks", () => {
    const parent = service.createTask({ projectId: PROJECT_A, title: "Parent" });
    const child = service.createTask({ projectId: PROJECT_A, title: "Child", parentId: parent.id });

    const detail = service.getTask(parent.id);

    expect(detail?.id).toBe(parent.id);
    expect(detail?.subtasks.map((t) => t.id)).toEqual([child.id]);
  });

  it("should return null when the task does not exist", () => {
    expect(service.getTask("T-404")).toBeNull();
  });

  it("should be a pure read", () => {
    const task = service.createTask({ projectId: PROJECT_A, title: "Quiet" });
    clearRecorded();

    service.getTask(task.id);

    expect(broadcasts).toEqual([]);
    expect(timeline).toEqual([]);
    expect(busEvents).toEqual([]);
  });
});

describe("TaskService.listTasks", () => {
  it("should return open tasks by default", () => {
    const open = service.createTask({ projectId: PROJECT_A, title: "open" });
    service.createTask({ projectId: PROJECT_A, title: "finished", status: "done" });

    expect(service.listTasks().map((t) => t.id)).toEqual([open.id]);
  });

  it("should pass the filter through to the store", () => {
    service.createTask({ projectId: PROJECT_A, title: "a" });
    const b = service.createTask({ projectId: PROJECT_B, title: "b", assignee: "raynor" });

    expect(service.listTasks({ projectId: PROJECT_B, assignee: "raynor" }).map((t) => t.id)).toEqual([b.id]);
  });

  it("should return an empty array when nothing matches", () => {
    expect(service.listTasks({ projectId: PROJECT_A })).toEqual([]);
  });
});

describe("TaskService.countOpenByProject", () => {
  it("should return open work keyed by project", () => {
    service.createTask({ projectId: PROJECT_A, title: "a" });
    service.createTask({ projectId: PROJECT_A, title: "b", status: "in_progress" });

    expect(service.countOpenByProject().get(PROJECT_A)).toEqual({ todo: 1, inProgress: 1 });
  });

  it("should return an empty map when there are no tasks", () => {
    expect(service.countOpenByProject().size).toBe(0);
  });

  it("should omit projects with nothing open", () => {
    service.createTask({ projectId: PROJECT_A, title: "a" });
    service.createTask({ projectId: PROJECT_B, title: "b", status: "done" });

    expect(service.countOpenByProject().has(PROJECT_B)).toBe(false);
  });
});

// ============================================================================
// updateTask
// ============================================================================

describe("TaskService.updateTask", () => {
  it("should broadcast task:updated and log what changed", () => {
    const task = service.createTask({ projectId: PROJECT_A, title: "Ship it" });
    clearRecorded();

    const { task: updated } = service.updateTask(task.id, { status: "in_progress", priority: "high" }, "raynor");

    expect(broadcasts).toEqual([{ type: "task:updated", projectId: PROJECT_A, task: updated }]);
    expect(timeline).toHaveLength(1);
    expect(timeline[0]).toMatchObject({
      eventType: "task_updated",
      agentId: "raynor",
      taskId: task.id,
    });
    expect(timeline[0]?.action).toBe("Updated T-1: to do → in progress, priority normal → high");
    expect(busNames()).toEqual(["task:updated"]);
    expect(busEvents[0]?.data).toMatchObject({ id: "T-1", status: "in_progress", previousStatus: "todo" });
  });

  it("should record completion as its own timeline event and bus event", () => {
    const task = service.createTask({ projectId: PROJECT_A, title: "Ship it" });
    clearRecorded();

    service.updateTask(task.id, { status: "done" }, "raynor");

    expect(timeline[0]).toMatchObject({
      eventType: "task_completed",
      agentId: "raynor",
      action: "Completed T-1: Ship it",
      taskId: "T-1",
    });
    expect(busNames()).toEqual(["task:updated", "task:completed"]);
  });

  it("should say a task was reopened when it leaves done", () => {
    const task = service.createTask({ projectId: PROJECT_A, title: "Ship it", status: "done" });
    clearRecorded();

    service.updateTask(task.id, { status: "todo" });

    expect(timeline[0]).toMatchObject({ eventType: "task_updated", action: "Reopened T-1: Ship it" });
  });

  it("should broadcast every subtask a parent's completion closed", () => {
    const parent = service.createTask({ projectId: PROJECT_A, title: "Parent" });
    const a = service.createTask({ projectId: PROJECT_A, title: "a", parentId: parent.id });
    const b = service.createTask({ projectId: PROJECT_A, title: "b", parentId: parent.id, status: "in_progress" });
    service.createTask({ projectId: PROJECT_A, title: "c", parentId: parent.id, status: "done" });
    clearRecorded();

    const result = service.updateTask(parent.id, { status: "done" });

    expect(result.cascaded.map((c) => c.task.id)).toEqual([a.id, b.id]);
    expect(broadcasts.map((m) => [m.type, m.task?.id])).toEqual([
      ["task:updated", parent.id],
      ["task:updated", a.id],
      ["task:updated", b.id],
    ]);
    // One timeline entry for the human reading the log, not one per subtask.
    expect(timeline).toHaveLength(1);
    expect(timeline[0]?.detail).toMatchObject({ cascaded: [a.id, b.id] });
    // But each subtask really was completed, so each gets its own bus event, with the
    // status it actually came from.
    expect(busNames().filter((n) => n === "task:completed")).toHaveLength(3);
    const updates = busEvents.filter((e) => e.name === "task:updated");
    expect(updates.map((e) => [e.data["id"], e.data["previousStatus"]])).toEqual([
      [parent.id, "in_progress"],
      [a.id, "todo"],
      [b.id, "in_progress"],
    ]);
  });

  it("should tell clients about the parent when starting a subtask starts it too", () => {
    const parent = service.createTask({ projectId: PROJECT_A, title: "Parent" });
    const child = service.createTask({ projectId: PROJECT_A, title: "child", parentId: parent.id });
    clearRecorded();

    service.updateTask(child.id, { status: "in_progress" }, "raynor");

    expect(broadcasts.map((m) => [m.type, m.task?.id, m.task?.status])).toEqual([
      ["task:updated", child.id, "in_progress"],
      ["task:updated", parent.id, "in_progress"],
    ]);
    expect(timeline).toHaveLength(1);
    expect(busNames()).toEqual(["task:updated", "task:updated"]);
  });

  it("should do nothing at all when the patch changes nothing", () => {
    const task = service.createTask({ projectId: PROJECT_A, title: "Same", status: "in_progress" });
    clearRecorded();

    const result = service.updateTask(task.id, { status: "in_progress" });

    expect(result.changed).toBe(false);
    expect(broadcasts).toEqual([]);
    expect(timeline).toEqual([]);
    expect(busEvents).toEqual([]);
  });

  it("should emit task:assigned only when the assignee changes to someone", () => {
    const task = service.createTask({ projectId: PROJECT_A, title: "Hot potato" });
    clearRecorded();

    service.updateTask(task.id, { assignee: "raynor" }, "user");
    expect(busNames()).toEqual(["task:updated", "task:assigned"]);
    expect(timeline[0]?.action).toBe("Updated T-1: assigned to raynor");

    clearRecorded();
    service.updateTask(task.id, { assignee: "raynor", priority: "low" });
    expect(busNames()).toEqual(["task:updated"]);

    clearRecorded();
    service.updateTask(task.id, { assignee: null });
    expect(busNames()).toEqual(["task:updated"]);
    expect(timeline[0]?.action).toBe("Updated T-1: unassigned");
  });

  it("should throw NOT_FOUND and fire nothing for an unknown task", () => {
    expectTaskError(() => service.updateTask("T-404", { title: "nope" }), "NOT_FOUND");

    expect(broadcasts).toEqual([]);
    expect(timeline).toEqual([]);
    expect(busEvents).toEqual([]);
  });
});

// ============================================================================
// deleteTask
// ============================================================================

describe("TaskService.deleteTask", () => {
  it("should broadcast task:deleted with every id that was removed", () => {
    const parent = service.createTask({ projectId: PROJECT_A, title: "Parent" });
    const child = service.createTask({ projectId: PROJECT_A, title: "Child", parentId: parent.id });
    clearRecorded();

    const result = service.deleteTask(parent.id, "raynor");

    expect(result.deletedIds).toEqual([parent.id, child.id]);
    expect(broadcasts).toEqual([
      { type: "task:deleted", projectId: PROJECT_A, taskIds: [parent.id, child.id] },
    ]);
    expect(store.getTask(parent.id)).toBeNull();
    expect(store.getTask(child.id)).toBeNull();
  });

  it("should record the deletion on the timeline and the bus", () => {
    const task = service.createTask({ projectId: PROJECT_A, title: "Mistake" });
    clearRecorded();

    service.deleteTask(task.id, "raynor");

    expect(timeline[0]).toMatchObject({
      eventType: "task_deleted",
      agentId: "raynor",
      action: "Deleted T-1: Mistake",
      taskId: "T-1",
    });
    expect(busNames()).toEqual(["task:deleted"]);
    expect(busEvents[0]?.data).toMatchObject({ id: "T-1", projectId: PROJECT_A, deletedIds: ["T-1"] });
  });

  it("should throw NOT_FOUND and fire nothing for an unknown task", () => {
    expectTaskError(() => service.deleteTask("T-404"), "NOT_FOUND");

    expect(broadcasts).toEqual([]);
    expect(timeline).toEqual([]);
    expect(busEvents).toEqual([]);
  });
});

// ============================================================================
// deleteProjectTasks
// ============================================================================

describe("TaskService.deleteProjectTasks", () => {
  it("should remove the project's tasks and tell clients which ids went", () => {
    const a = service.createTask({ projectId: PROJECT_A, title: "a" });
    const b = service.createTask({ projectId: PROJECT_A, title: "b", parentId: a.id });
    const keep = service.createTask({ projectId: PROJECT_B, title: "keep" });
    clearRecorded();

    const removed = service.deleteProjectTasks(PROJECT_A);

    expect(removed).toBe(2);
    expect(broadcasts).toEqual([{ type: "task:deleted", projectId: PROJECT_A, taskIds: [a.id, b.id] }]);
    expect(store.getTask(keep.id)).not.toBeNull();
  });

  it("should return 0 and stay silent when the project has no tasks", () => {
    expect(service.deleteProjectTasks(PROJECT_A)).toBe(0);
    expect(broadcasts).toEqual([]);
  });

  it("should not write one timeline entry per task", () => {
    service.createTask({ projectId: PROJECT_A, title: "a" });
    service.createTask({ projectId: PROJECT_A, title: "b" });
    clearRecorded();

    service.deleteProjectTasks(PROJECT_A);

    // The project's removal is the event; its tasks going with it is a consequence.
    expect(timeline).toEqual([]);
  });
});

// ============================================================================
// Side-effect isolation
// ============================================================================

describe("TaskService side effects", () => {
  it("should keep the change when the broadcast throws", () => {
    service = build({
      wsBroadcast: vi.fn(() => {
        throw new Error("socket gone");
      }),
    });

    const task = service.createTask({ projectId: PROJECT_A, title: "Durable" });

    expect(store.getTask(task.id)).toEqual(task);
    expect(busNames()).toEqual(["task:created"]);
  });

  it("should work without a timeline store", () => {
    service = createTaskService({ taskStore: store, wsBroadcast: (msg) => broadcasts.push(msg) });

    const task = service.createTask({ projectId: PROJECT_A, title: "No timeline" });
    service.updateTask(task.id, { status: "done" });

    expect(broadcasts.map((m) => m.type)).toEqual(["task:created", "task:updated"]);
  });
});
