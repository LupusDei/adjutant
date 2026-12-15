/**
 * Tests for TaskStore — the data layer of Adjutant's built-in task tracker.
 *
 * Runs against a real in-memory SQLite database with the real migrations applied,
 * so every assertion exercises the actual schema (CHECK constraints, the
 * ON DELETE CASCADE on parent_id, the AUTOINCREMENT id source) rather than a mock.
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import Database from "better-sqlite3";

import { runMigrations } from "../../src/services/database.js";
import { createTaskStore, type CreateTaskParams, type TaskStore } from "../../src/services/task-store.js";
import { TaskError, type Task } from "../../src/types/tasks.js";

const PROJECT_A = "11111111-aaaa-4aaa-8aaa-111111111111";
const PROJECT_B = "22222222-bbbb-4bbb-8bbb-222222222222";

let db: Database.Database;
let store: TaskStore;
let clock: number;

/** Deterministic, strictly increasing clock so ordering assertions are stable. */
function tick(): string {
  clock += 1000;
  return new Date(clock).toISOString();
}

beforeEach(() => {
  db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  runMigrations(db);
  clock = Date.parse("2026-12-15T00:00:00.000Z");
  store = createTaskStore(db, { now: tick });
});

afterEach(() => {
  db.close();
});

/** Create a task and return just the task — all most of these tests care about. */
function create(input: CreateTaskParams): Task {
  return store.createTask(input).task;
}

function expectTaskError(fn: () => unknown, code: TaskError["code"]): TaskError {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(TaskError);
    expect((err as TaskError).code).toBe(code);
    return err as TaskError;
  }
  throw new Error(`expected a TaskError(${code}) but nothing was thrown`);
}

// ============================================================================
// createTask
// ============================================================================

describe("TaskStore.createTask", () => {
  it("should create a task with defaults when only projectId and title are given", () => {
    const task = create({ projectId: PROJECT_A, title: "Write the task store" });

    expect(task.id).toBe("T-1");
    expect(task.projectId).toBe(PROJECT_A);
    expect(task.title).toBe("Write the task store");
    expect(task.description).toBe("");
    expect(task.status).toBe("todo");
    expect(task.priority).toBe("normal");
    expect(task.assignee).toBeNull();
    expect(task.parentId).toBeNull();
    expect(task.createdBy).toBe("user");
    expect(task.completedAt).toBeNull();
    expect(task.subtaskCount).toBe(0);
    expect(task.subtaskDoneCount).toBe(0);
    expect(task.createdAt).toBe(task.updatedAt);
  });

  it("should persist every optional field when provided", () => {
    const task = create({
      projectId: PROJECT_A,
      title: "Ship iOS build",
      description: "Bump the version and push to main",
      status: "in_progress",
      priority: "high",
      assignee: "raynor",
      createdBy: "kerrigan",
    });

    expect(task.description).toBe("Bump the version and push to main");
    expect(task.status).toBe("in_progress");
    expect(task.priority).toBe("high");
    expect(task.assignee).toBe("raynor");
    expect(task.createdBy).toBe("kerrigan");
  });

  it("should assign sequential global ids across projects", () => {
    const a = create({ projectId: PROJECT_A, title: "one" });
    const b = create({ projectId: PROJECT_B, title: "two" });
    const c = create({ projectId: PROJECT_A, title: "three" });

    expect([a.id, b.id, c.id]).toEqual(["T-1", "T-2", "T-3"]);
  });

  it("should never reuse the id of a deleted task", () => {
    const first = create({ projectId: PROJECT_A, title: "first" });
    store.deleteTask(first.id);

    const second = create({ projectId: PROJECT_A, title: "second" });

    expect(second.id).toBe("T-2");
  });

  it("should trim the title and reject one that is blank", () => {
    const task = create({ projectId: PROJECT_A, title: "  padded  " });
    expect(task.title).toBe("padded");

    expectTaskError(() => create({ projectId: PROJECT_A, title: "   " }), "VALIDATION_ERROR");
  });

  it("should stamp completedAt when a task is created already done", () => {
    const task = create({ projectId: PROJECT_A, title: "Logged after the fact", status: "done" });

    expect(task.status).toBe("done");
    expect(task.completedAt).toBe(task.createdAt);
  });

  it("should treat a blank assignee as unassigned", () => {
    const task = create({ projectId: PROJECT_A, title: "x", assignee: "   " });
    expect(task.assignee).toBeNull();
  });

  it("should create a subtask under a parent in the same project", () => {
    const parent = create({ projectId: PROJECT_A, title: "Parent" });
    const child = create({ projectId: PROJECT_A, title: "Child", parentId: parent.id });

    expect(child.parentId).toBe(parent.id);
    expect(store.getTask(parent.id)?.subtaskCount).toBe(1);
  });

  it("should reject a parent that does not exist", () => {
    expectTaskError(
      () => create({ projectId: PROJECT_A, title: "orphan", parentId: "T-999" }),
      "VALIDATION_ERROR",
    );
  });

  it("should reject a parent that lives in a different project", () => {
    const parent = create({ projectId: PROJECT_A, title: "Parent" });

    expectTaskError(
      () => create({ projectId: PROJECT_B, title: "Child", parentId: parent.id }),
      "VALIDATION_ERROR",
    );
  });

  it("should reject nesting deeper than one level", () => {
    const parent = create({ projectId: PROJECT_A, title: "Parent" });
    const child = create({ projectId: PROJECT_A, title: "Child", parentId: parent.id });

    const err = expectTaskError(
      () => create({ projectId: PROJECT_A, title: "Grandchild", parentId: child.id }),
      "VALIDATION_ERROR",
    );
    expect(err.message).toMatch(/one level/i);
  });
});

// ============================================================================
// getTask
// ============================================================================

describe("TaskStore.getTask", () => {
  it("should return the task when it exists", () => {
    const created = create({ projectId: PROJECT_A, title: "Find me" });
    expect(store.getTask(created.id)).toEqual(created);
  });

  it("should return null when the id is unknown", () => {
    expect(store.getTask("T-404")).toBeNull();
  });

  it("should report subtask progress on the parent", () => {
    const parent = create({ projectId: PROJECT_A, title: "Parent" });
    create({ projectId: PROJECT_A, title: "a", parentId: parent.id, status: "done" });
    create({ projectId: PROJECT_A, title: "b", parentId: parent.id });
    create({ projectId: PROJECT_A, title: "c", parentId: parent.id, status: "in_progress" });

    const fetched = store.getTask(parent.id);

    expect(fetched?.subtaskCount).toBe(3);
    expect(fetched?.subtaskDoneCount).toBe(1);
  });

  it("should match ids case-insensitively so a typed 't-1' still resolves", () => {
    const created = create({ projectId: PROJECT_A, title: "Case" });
    expect(store.getTask("t-1")?.id).toBe(created.id);
  });
});

// ============================================================================
// getTaskDetail
// ============================================================================

describe("TaskStore.getTaskDetail", () => {
  it("should return a parent with its subtasks in list order", () => {
    const parent = create({ projectId: PROJECT_A, title: "Parent" });
    const queued = create({ projectId: PROJECT_A, title: "queued", parentId: parent.id });
    const active = create({
      projectId: PROJECT_A,
      title: "active",
      parentId: parent.id,
      status: "in_progress",
    });
    const finished = create({
      projectId: PROJECT_A,
      title: "finished",
      parentId: parent.id,
      status: "done",
    });

    const detail = store.getTaskDetail(parent.id);

    // Unlike listTasks, a detail view shows finished subtasks too.
    expect(detail?.subtasks.map((t) => t.id)).toEqual([active.id, queued.id, finished.id]);
    expect(detail?.parent).toBeNull();
    expect(detail?.subtaskCount).toBe(3);
  });

  it("should return a subtask with a summary of its parent", () => {
    const parent = create({ projectId: PROJECT_A, title: "Parent", status: "in_progress" });
    const child = create({ projectId: PROJECT_A, title: "child", parentId: parent.id });

    const detail = store.getTaskDetail(child.id);

    expect(detail?.parent).toEqual({ id: parent.id, title: "Parent", status: "in_progress" });
    expect(detail?.subtasks).toEqual([]);
  });

  it("should return null when the id is unknown", () => {
    expect(store.getTaskDetail("T-404")).toBeNull();
  });
});

// ============================================================================
// listTasks
// ============================================================================

describe("TaskStore.listTasks", () => {
  it("should return an empty array when there are no tasks", () => {
    expect(store.listTasks()).toEqual([]);
  });

  it("should exclude done tasks by default", () => {
    create({ projectId: PROJECT_A, title: "todo" });
    create({ projectId: PROJECT_A, title: "doing", status: "in_progress" });
    create({ projectId: PROJECT_A, title: "done", status: "done" });

    const titles = store.listTasks().map((t) => t.title);

    expect(titles).toEqual(["doing", "todo"]);
  });

  it("should filter by an exact status, and return everything for 'all'", () => {
    create({ projectId: PROJECT_A, title: "todo" });
    create({ projectId: PROJECT_A, title: "doing", status: "in_progress" });
    create({ projectId: PROJECT_A, title: "done", status: "done" });

    expect(store.listTasks({ status: "done" }).map((t) => t.title)).toEqual(["done"]);
    expect(store.listTasks({ status: "todo" }).map((t) => t.title)).toEqual(["todo"]);
    expect(store.listTasks({ status: "all" })).toHaveLength(3);
  });

  it("should scope to a single project", () => {
    create({ projectId: PROJECT_A, title: "a" });
    create({ projectId: PROJECT_B, title: "b" });

    expect(store.listTasks({ projectId: PROJECT_B }).map((t) => t.title)).toEqual(["b"]);
  });

  it("should filter by assignee", () => {
    create({ projectId: PROJECT_A, title: "mine", assignee: "raynor" });
    create({ projectId: PROJECT_A, title: "theirs", assignee: "kerrigan" });
    create({ projectId: PROJECT_A, title: "nobody" });

    expect(store.listTasks({ assignee: "raynor" }).map((t) => t.title)).toEqual(["mine"]);
  });

  it("should return only top-level tasks when parentId is null, and only subtasks when it is an id", () => {
    const parent = create({ projectId: PROJECT_A, title: "parent" });
    create({ projectId: PROJECT_A, title: "child", parentId: parent.id });
    create({ projectId: PROJECT_A, title: "sibling" });

    expect(store.listTasks({ parentId: null }).map((t) => t.title)).toEqual(["parent", "sibling"]);
    expect(store.listTasks({ parentId: parent.id }).map((t) => t.title)).toEqual(["child"]);
    expect(store.listTasks()).toHaveLength(3);
  });

  it("should order in-progress first, then by priority, then oldest first", () => {
    create({ projectId: PROJECT_A, title: "normal-old" });
    create({ projectId: PROJECT_A, title: "low" , priority: "low" });
    create({ projectId: PROJECT_A, title: "high", priority: "high" });
    create({ projectId: PROJECT_A, title: "normal-new" });
    create({ projectId: PROJECT_A, title: "doing-low", status: "in_progress", priority: "low" });

    expect(store.listTasks().map((t) => t.title)).toEqual([
      "doing-low",
      "high",
      "normal-old",
      "normal-new",
      "low",
    ]);
  });

  it("should order done tasks most-recently-completed first", () => {
    const a = create({ projectId: PROJECT_A, title: "finished-first" });
    const b = create({ projectId: PROJECT_A, title: "finished-second" });
    store.updateTask(a.id, { status: "done" });
    store.updateTask(b.id, { status: "done" });

    expect(store.listTasks({ status: "done" }).map((t) => t.title)).toEqual([
      "finished-second",
      "finished-first",
    ]);
  });

  it("should search title, description and id without being case-sensitive", () => {
    create({ projectId: PROJECT_A, title: "Fix the Tailscale handshake" });
    create({ projectId: PROJECT_A, title: "Unrelated", description: "mentions TAILSCALE in passing" });
    create({ projectId: PROJECT_A, title: "Something else" });

    expect(store.listTasks({ search: "tailscale" })).toHaveLength(2);
    expect(store.listTasks({ search: "t-3" }).map((t) => t.title)).toEqual(["Something else"]);
  });

  it("should treat LIKE wildcards in the search term as literal text", () => {
    create({ projectId: PROJECT_A, title: "100% done" });
    create({ projectId: PROJECT_A, title: "half done" });

    expect(store.listTasks({ search: "100%" }).map((t) => t.title)).toEqual(["100% done"]);
    expect(store.listTasks({ search: "_" })).toEqual([]);
  });

  it("should honour the limit", () => {
    for (let i = 0; i < 5; i++) create({ projectId: PROJECT_A, title: `task ${i}` });

    expect(store.listTasks({ limit: 2 })).toHaveLength(2);
  });
});

// ============================================================================
// updateTask
// ============================================================================

describe("TaskStore.updateTask", () => {
  it("should update the fields provided and leave the rest alone", () => {
    const task = create({ projectId: PROJECT_A, title: "Original", description: "keep me" });

    const { task: updated } = store.updateTask(task.id, { title: "Renamed", priority: "high" });

    expect(updated.title).toBe("Renamed");
    expect(updated.priority).toBe("high");
    expect(updated.description).toBe("keep me");
    expect(updated.status).toBe("todo");
    expect(updated.updatedAt > task.updatedAt).toBe(true);
  });

  it("should return the task as it was before the update so callers can diff it", () => {
    const task = create({ projectId: PROJECT_A, title: "Original", assignee: "raynor" });

    const { previous, task: updated } = store.updateTask(task.id, {
      status: "in_progress",
      assignee: "kerrigan",
    });

    expect(previous).toEqual(task);
    expect(updated.status).toBe("in_progress");
    expect(updated.assignee).toBe("kerrigan");
  });

  it("should leave the task untouched when the patch changes nothing", () => {
    const task = create({ projectId: PROJECT_A, title: "Same", priority: "high" });

    const result = store.updateTask(task.id, { title: "Same", priority: "high", status: "todo" });

    // No write: updatedAt must not move, or every idempotent retry would look like an edit.
    expect(result.changed).toBe(false);
    expect(result.task).toEqual(task);
    expect(store.getTask(task.id)?.updatedAt).toBe(task.updatedAt);
  });

  it("should report changed when at least one field differs", () => {
    const task = create({ projectId: PROJECT_A, title: "Same" });

    const result = store.updateTask(task.id, { title: "Same", priority: "low" });

    expect(result.changed).toBe(true);
    expect(result.task.updatedAt > task.updatedAt).toBe(true);
  });

  it("should throw NOT_FOUND for an unknown id", () => {
    expectTaskError(() => store.updateTask("T-404", { title: "nope" }), "NOT_FOUND");
  });

  it("should reject an empty patch", () => {
    const task = create({ projectId: PROJECT_A, title: "x" });
    expectTaskError(() => store.updateTask(task.id, {}), "VALIDATION_ERROR");
  });

  it("should set completedAt when a task is completed and clear it when reopened", () => {
    const task = create({ projectId: PROJECT_A, title: "x" });

    const done = store.updateTask(task.id, { status: "done" }).task;
    expect(done.completedAt).toBe(done.updatedAt);

    const reopened = store.updateTask(task.id, { status: "todo" }).task;
    expect(reopened.completedAt).toBeNull();
  });

  it("should keep the original completedAt when a done task is edited again", () => {
    const task = create({ projectId: PROJECT_A, title: "x" });
    const done = store.updateTask(task.id, { status: "done" }).task;

    const edited = store.updateTask(task.id, { title: "y", status: "done" }).task;

    expect(edited.completedAt).toBe(done.completedAt);
  });

  it("should complete every open subtask when the parent is completed", () => {
    const parent = create({ projectId: PROJECT_A, title: "parent" });
    const open = create({ projectId: PROJECT_A, title: "open", parentId: parent.id });
    const doing = create({ projectId: PROJECT_A, title: "doing", parentId: parent.id, status: "in_progress" });
    const already = create({ projectId: PROJECT_A, title: "already", parentId: parent.id, status: "done" });

    const result = store.updateTask(parent.id, { status: "done" });

    expect(result.task.status).toBe("done");
    expect(result.task.subtaskDoneCount).toBe(3);
    expect(result.cascaded.map((c) => [c.task.id, c.previousStatus])).toEqual([
      [open.id, "todo"],
      [doing.id, "in_progress"],
    ]);
    expect(result.cascaded.every((c) => c.task.status === "done")).toBe(true);
    expect(store.getTask(already.id)?.completedAt).toBe(already.completedAt);
    expect(store.getTask(open.id)?.status).toBe("done");
  });

  it("should not reopen subtasks when the parent is reopened", () => {
    const parent = create({ projectId: PROJECT_A, title: "parent" });
    const child = create({ projectId: PROJECT_A, title: "child", parentId: parent.id });
    store.updateTask(parent.id, { status: "done" });

    const result = store.updateTask(parent.id, { status: "in_progress" });

    expect(result.cascaded).toEqual([]);
    expect(store.getTask(child.id)?.status).toBe("done");
  });

  it("should leave the parent open when its last subtask is completed", () => {
    const parent = create({ projectId: PROJECT_A, title: "parent" });
    const child = create({ projectId: PROJECT_A, title: "child", parentId: parent.id });

    store.updateTask(child.id, { status: "done" });

    const fetched = store.getTask(parent.id);
    expect(fetched?.status).toBe("todo");
    expect(fetched?.subtaskDoneCount).toBe(1);
  });

  it("should clear the assignee when it is set to null", () => {
    const task = create({ projectId: PROJECT_A, title: "x", assignee: "raynor" });

    expect(store.updateTask(task.id, { assignee: null }).task.assignee).toBeNull();
  });

  it("should move a task under a parent, and back to the top level", () => {
    const parent = create({ projectId: PROJECT_A, title: "parent" });
    const task = create({ projectId: PROJECT_A, title: "loose" });

    expect(store.updateTask(task.id, { parentId: parent.id }).task.parentId).toBe(parent.id);
    expect(store.updateTask(task.id, { parentId: null }).task.parentId).toBeNull();
  });

  it("should refuse to make a task its own parent", () => {
    const task = create({ projectId: PROJECT_A, title: "x" });
    expectTaskError(() => store.updateTask(task.id, { parentId: task.id }), "VALIDATION_ERROR");
  });

  it("should refuse to nest a task that already has subtasks", () => {
    const parent = create({ projectId: PROJECT_A, title: "parent" });
    create({ projectId: PROJECT_A, title: "child", parentId: parent.id });
    const other = create({ projectId: PROJECT_A, title: "other" });

    const err = expectTaskError(() => store.updateTask(parent.id, { parentId: other.id }), "VALIDATION_ERROR");
    expect(err.message).toMatch(/one level/i);
  });

  it("should refuse a parent in another project", () => {
    const parent = create({ projectId: PROJECT_B, title: "elsewhere" });
    const task = create({ projectId: PROJECT_A, title: "x" });

    expectTaskError(() => store.updateTask(task.id, { parentId: parent.id }), "VALIDATION_ERROR");
  });
});

// ============================================================================
// deleteTask
// ============================================================================

describe("TaskStore.deleteTask", () => {
  it("should delete the task and return what was removed", () => {
    const task = create({ projectId: PROJECT_A, title: "delete me" });

    const result = store.deleteTask(task.id);

    expect(result.task.id).toBe(task.id);
    expect(result.deletedIds).toEqual([task.id]);
    expect(store.getTask(task.id)).toBeNull();
  });

  it("should throw NOT_FOUND for an unknown id", () => {
    expectTaskError(() => store.deleteTask("T-404"), "NOT_FOUND");
  });

  it("should delete a parent's subtasks with it", () => {
    const parent = create({ projectId: PROJECT_A, title: "parent" });
    const a = create({ projectId: PROJECT_A, title: "a", parentId: parent.id });
    const b = create({ projectId: PROJECT_A, title: "b", parentId: parent.id });
    const survivor = create({ projectId: PROJECT_A, title: "survivor" });

    const result = store.deleteTask(parent.id);

    expect(result.deletedIds.sort()).toEqual([parent.id, a.id, b.id].sort());
    expect(store.listTasks({ status: "all" }).map((t) => t.id)).toEqual([survivor.id]);
  });

  it("should update the parent's counts when a subtask is deleted", () => {
    const parent = create({ projectId: PROJECT_A, title: "parent" });
    const child = create({ projectId: PROJECT_A, title: "child", parentId: parent.id });

    store.deleteTask(child.id);

    expect(store.getTask(parent.id)?.subtaskCount).toBe(0);
  });
});

// ============================================================================
// deleteProjectTasks
// ============================================================================

describe("TaskStore.deleteProjectTasks", () => {
  it("should remove every task in the project and report which ids went", () => {
    const parent = create({ projectId: PROJECT_A, title: "parent" });
    const child = create({ projectId: PROJECT_A, title: "child", parentId: parent.id });
    create({ projectId: PROJECT_B, title: "other project" });

    expect(store.deleteProjectTasks(PROJECT_A)).toEqual([parent.id, child.id]);
    expect(store.listTasks({ status: "all" }).map((t) => t.title)).toEqual(["other project"]);
  });

  it("should return an empty array when the project has no tasks", () => {
    expect(store.deleteProjectTasks(PROJECT_A)).toEqual([]);
  });

  it("should leave other projects untouched", () => {
    create({ projectId: PROJECT_B, title: "keep" });

    store.deleteProjectTasks(PROJECT_A);

    expect(store.listTasks({ projectId: PROJECT_B })).toHaveLength(1);
  });
});

// ============================================================================
// A parent is never less active than its open subtasks
// ============================================================================

describe("TaskStore parent activity", () => {
  it("should start the parent when one of its subtasks is started", () => {
    const parent = create({ projectId: PROJECT_A, title: "parent" });
    const child = create({ projectId: PROJECT_A, title: "child", parentId: parent.id });

    const result = store.updateTask(child.id, { status: "in_progress" });

    expect(result.cascaded.map((c) => [c.task.id, c.task.status, c.previousStatus])).toEqual([
      [parent.id, "in_progress", "todo"],
    ]);
    expect(store.getTask(parent.id)?.status).toBe("in_progress");
  });

  it("should start the parent when a subtask is created already in progress", () => {
    const parent = create({ projectId: PROJECT_A, title: "parent" });

    const result = store.createTask({
      projectId: PROJECT_A,
      title: "child",
      parentId: parent.id,
      status: "in_progress",
    });

    expect(result.cascaded.map((c) => [c.task.id, c.previousStatus])).toEqual([[parent.id, "todo"]]);
    expect(store.getTask(parent.id)?.status).toBe("in_progress");
  });

  it("should reopen a finished parent when new work is added under it", () => {
    const parent = create({ projectId: PROJECT_A, title: "parent", status: "done" });

    const result = store.createTask({ projectId: PROJECT_A, title: "one more thing", parentId: parent.id });

    expect(result.cascaded.map((c) => [c.task.id, c.previousStatus])).toEqual([[parent.id, "done"]]);
    const reopened = store.getTask(parent.id);
    expect(reopened?.status).toBe("todo");
    expect(reopened?.completedAt).toBeNull();
  });

  it("should reopen a finished parent when one of its subtasks is reopened", () => {
    const parent = create({ projectId: PROJECT_A, title: "parent" });
    const child = create({ projectId: PROJECT_A, title: "child", parentId: parent.id });
    store.updateTask(parent.id, { status: "done" });

    store.updateTask(child.id, { status: "in_progress" });

    expect(store.getTask(parent.id)?.status).toBe("in_progress");
  });

  it("should start the new parent when a task already in progress is moved under it", () => {
    const parent = create({ projectId: PROJECT_A, title: "parent" });
    const task = create({ projectId: PROJECT_A, title: "loose", status: "in_progress" });

    const result = store.updateTask(task.id, { parentId: parent.id });

    expect(result.cascaded.map((c) => c.task.id)).toEqual([parent.id]);
    expect(store.getTask(parent.id)?.status).toBe("in_progress");
  });

  it("should leave the parent alone when it is already at least as active", () => {
    const parent = create({ projectId: PROJECT_A, title: "parent", status: "in_progress" });

    const created = store.createTask({ projectId: PROJECT_A, title: "child", parentId: parent.id });
    const started = store.updateTask(created.task.id, { status: "in_progress" });
    const paused = store.updateTask(created.task.id, { status: "todo" });

    expect([created, started, paused].map((r) => r.cascaded)).toEqual([[], [], []]);
    expect(store.getTask(parent.id)).toMatchObject({ status: "in_progress", updatedAt: parent.updatedAt });
  });

  it("should not touch the parent when the edit is not about status or placement", () => {
    const parent = create({ projectId: PROJECT_A, title: "parent" });
    const child = create({ projectId: PROJECT_A, title: "child", parentId: parent.id, status: "in_progress" });
    // The operator explicitly parks the parent; renaming a subtask must not undo that.
    store.updateTask(parent.id, { status: "todo" });

    const result = store.updateTask(child.id, { title: "renamed" });

    expect(result.cascaded).toEqual([]);
    expect(store.getTask(parent.id)?.status).toBe("todo");
  });
});

// ============================================================================
// countOpenByProject
// ============================================================================

describe("TaskStore.countOpenByProject", () => {
  it("should count open work per project and ignore what is done", () => {
    create({ projectId: PROJECT_A, title: "a1" });
    create({ projectId: PROJECT_A, title: "a2", status: "in_progress" });
    create({ projectId: PROJECT_A, title: "a3", status: "done" });
    create({ projectId: PROJECT_B, title: "b1" });

    const counts = store.countOpenByProject();

    expect(counts.get(PROJECT_A)).toEqual({ todo: 1, inProgress: 1 });
    expect(counts.get(PROJECT_B)).toEqual({ todo: 1, inProgress: 0 });
  });

  it("should return an empty map when nothing is open", () => {
    create({ projectId: PROJECT_A, title: "finished", status: "done" });

    expect(store.countOpenByProject().size).toBe(0);
  });

  it("should count a task's open subtasks instead of the task itself", () => {
    const parent = create({ projectId: PROJECT_A, title: "parent" });
    create({ projectId: PROJECT_A, title: "doing", parentId: parent.id, status: "in_progress" });
    create({ projectId: PROJECT_A, title: "next", parentId: parent.id });
    create({ projectId: PROJECT_A, title: "later", parentId: parent.id });

    expect(store.countOpenByProject().get(PROJECT_A)).toEqual({ todo: 2, inProgress: 1 });
  });

  it("should still count a parent whose subtasks are all done, because it is what is left", () => {
    const parent = create({ projectId: PROJECT_A, title: "parent", status: "in_progress" });
    create({ projectId: PROJECT_A, title: "child", parentId: parent.id, status: "done" });

    expect(store.countOpenByProject().get(PROJECT_A)).toEqual({ todo: 0, inProgress: 1 });
  });
});
