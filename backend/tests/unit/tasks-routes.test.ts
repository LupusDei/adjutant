/**
 * Tests for the tasks REST routes.
 *
 * The router is exercised over HTTP (supertest) against the real TaskService and a
 * real in-memory database, so these tests cover what a client actually sees: the
 * query-string parsing, status codes, the response envelope, and error mapping.
 * Business rules are covered by task-service / task-store tests.
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import Database from "better-sqlite3";
import express from "express";
import request from "supertest";

import { runMigrations } from "../../src/services/database.js";
import { resetEventBus } from "../../src/services/event-bus.js";
import { createTaskStore } from "../../src/services/task-store.js";
import { createTaskService, type TaskService } from "../../src/services/task-service.js";
import { createTasksRouter } from "../../src/routes/tasks.js";
import type { Task, TaskDetail } from "../../src/types/tasks.js";

const PROJECT_A = "11111111-aaaa-4aaa-8aaa-111111111111";
const PROJECT_B = "22222222-bbbb-4bbb-8bbb-222222222222";

let db: Database.Database;
let service: TaskService;
let app: express.Express;

/** Titles in the order the API returned them. */
function titles(res: request.Response): string[] {
  return (res.body.data.tasks as Task[]).map((t) => t.title);
}

beforeEach(() => {
  resetEventBus();
  db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  runMigrations(db);
  service = createTaskService({
    taskStore: createTaskStore(db),
    wsBroadcast: () => undefined,
    projectExists: (id) => id === PROJECT_A || id === PROJECT_B,
  });
  app = express();
  app.use(express.json());
  app.use("/api/tasks", createTasksRouter(service));
});

afterEach(() => {
  db.close();
  resetEventBus();
});

// ============================================================================
// GET /api/tasks
// ============================================================================

describe("GET /api/tasks", () => {
  it("should return open tasks in the standard envelope", async () => {
    service.createTask({ projectId: PROJECT_A, title: "open" });
    service.createTask({ projectId: PROJECT_A, title: "finished", status: "done" });

    const res = await request(app).get("/api/tasks");

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(titles(res)).toEqual(["open"]);
    expect(res.body.data.total).toBe(1);
  });

  it("should combine projectId, status, assignee and q filters", async () => {
    service.createTask({ projectId: PROJECT_A, title: "Fix login", assignee: "raynor", status: "in_progress" });
    service.createTask({ projectId: PROJECT_A, title: "Fix logout", assignee: "kerrigan", status: "in_progress" });
    service.createTask({ projectId: PROJECT_B, title: "Fix login too", assignee: "raynor", status: "in_progress" });
    service.createTask({ projectId: PROJECT_A, title: "Write docs", assignee: "raynor", status: "in_progress" });

    const res = await request(app).get("/api/tasks").query({
      projectId: PROJECT_A,
      status: "in_progress",
      assignee: "raynor",
      q: "fix",
    });

    expect(res.status).toBe(200);
    expect(titles(res)).toEqual(["Fix login"]);
  });

  it("should return only top-level tasks for parentId=none and only subtasks for a parent id", async () => {
    const parent = service.createTask({ projectId: PROJECT_A, title: "parent" });
    service.createTask({ projectId: PROJECT_A, title: "child", parentId: parent.id });

    const topLevel = await request(app).get("/api/tasks").query({ parentId: "none" });
    const children = await request(app).get("/api/tasks").query({ parentId: parent.id });

    expect(titles(topLevel)).toEqual(["parent"]);
    expect(titles(children)).toEqual(["child"]);
  });

  it("should respect the limit", async () => {
    for (const title of ["a", "b", "c"]) service.createTask({ projectId: PROJECT_A, title });

    const res = await request(app).get("/api/tasks").query({ limit: "2" });

    expect(titles(res)).toEqual(["a", "b"]);
  });

  it("should return 400 for an unknown status", async () => {
    const res = await request(app).get("/api/tasks").query({ status: "closed" });

    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("should return 400 for a limit that is not a positive integer", async () => {
    const res = await request(app).get("/api/tasks").query({ limit: "0" });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
  });
});

// ============================================================================
// POST /api/tasks
// ============================================================================

describe("POST /api/tasks", () => {
  it("should create a task for the operator and return 201", async () => {
    const res = await request(app)
      .post("/api/tasks")
      .send({ projectId: PROJECT_A, title: "  Ship the tracker  ", priority: "high" });

    expect(res.status).toBe(201);
    const task = res.body.data.task as Task;
    expect(task).toMatchObject({
      id: "T-1",
      projectId: PROJECT_A,
      title: "Ship the tracker",
      priority: "high",
      status: "todo",
      createdBy: "user",
    });
    expect(service.getTask("T-1")?.title).toBe("Ship the tracker");
  });

  it("should ignore a client-supplied createdBy", async () => {
    const res = await request(app)
      .post("/api/tasks")
      .send({ projectId: PROJECT_A, title: "x", createdBy: "raynor" });

    expect(res.status).toBe(201);
    expect(res.body.data.task.createdBy).toBe("user");
  });

  it("should return 400 when the title is missing", async () => {
    const res = await request(app).post("/api/tasks").send({ projectId: PROJECT_A });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
    expect(res.body.error.message).toMatch(/title/);
  });

  it("should return 400 for a project that does not exist", async () => {
    const res = await request(app).post("/api/tasks").send({ projectId: "nope", title: "x" });

    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/unknown project/i);
  });
});

// ============================================================================
// GET /api/tasks/:id
// ============================================================================

describe("GET /api/tasks/:id", () => {
  it("should return the task with its subtasks", async () => {
    const parent = service.createTask({ projectId: PROJECT_A, title: "parent" });
    const child = service.createTask({ projectId: PROJECT_A, title: "child", parentId: parent.id });

    const res = await request(app).get(`/api/tasks/${parent.id}`);

    expect(res.status).toBe(200);
    const detail = res.body.data.task as TaskDetail;
    expect(detail.id).toBe(parent.id);
    expect(detail.subtasks.map((t) => t.id)).toEqual([child.id]);
    expect(detail.parent).toBeNull();
  });

  it("should accept a lower-case id", async () => {
    service.createTask({ projectId: PROJECT_A, title: "x" });

    const res = await request(app).get("/api/tasks/t-1");

    expect(res.status).toBe(200);
    expect(res.body.data.task.id).toBe("T-1");
  });

  it("should return 404 for an unknown id", async () => {
    const res = await request(app).get("/api/tasks/T-404");

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("NOT_FOUND");
  });
});

// ============================================================================
// PATCH /api/tasks/:id
// ============================================================================

describe("PATCH /api/tasks/:id", () => {
  it("should update the task and return it", async () => {
    const task = service.createTask({ projectId: PROJECT_A, title: "x" });

    const res = await request(app).patch(`/api/tasks/${task.id}`).send({ status: "in_progress", assignee: "raynor" });

    expect(res.status).toBe(200);
    expect(res.body.data.task).toMatchObject({ id: task.id, status: "in_progress", assignee: "raynor" });
    expect(res.body.data.cascaded).toEqual([]);
  });

  it("should return the subtasks a completion closed as plain tasks", async () => {
    const parent = service.createTask({ projectId: PROJECT_A, title: "parent" });
    const child = service.createTask({ projectId: PROJECT_A, title: "child", parentId: parent.id });

    const res = await request(app).patch(`/api/tasks/${parent.id}`).send({ status: "done" });

    expect(res.status).toBe(200);
    expect(res.body.data.task.subtaskDoneCount).toBe(1);
    expect(res.body.data.cascaded).toEqual([expect.objectContaining({ id: child.id, status: "done" })]);
  });

  it("should clear the assignee when it is null", async () => {
    const task = service.createTask({ projectId: PROJECT_A, title: "x", assignee: "raynor" });

    const res = await request(app).patch(`/api/tasks/${task.id}`).send({ assignee: null });

    expect(res.status).toBe(200);
    expect(res.body.data.task.assignee).toBeNull();
  });

  it("should return 400 for an empty patch", async () => {
    const task = service.createTask({ projectId: PROJECT_A, title: "x" });

    const res = await request(app).patch(`/api/tasks/${task.id}`).send({});

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("should return 400 for a status the tracker does not have", async () => {
    const task = service.createTask({ projectId: PROJECT_A, title: "x" });

    const res = await request(app).patch(`/api/tasks/${task.id}`).send({ status: "closed" });

    expect(res.status).toBe(400);
    expect(service.getTask(task.id)?.status).toBe("todo");
  });

  it("should return 404 for an unknown id", async () => {
    const res = await request(app).patch("/api/tasks/T-404").send({ title: "y" });

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("NOT_FOUND");
  });
});

// ============================================================================
// DELETE /api/tasks/:id
// ============================================================================

describe("DELETE /api/tasks/:id", () => {
  it("should delete the task and its subtasks and report the ids", async () => {
    const parent = service.createTask({ projectId: PROJECT_A, title: "parent" });
    const child = service.createTask({ projectId: PROJECT_A, title: "child", parentId: parent.id });

    const res = await request(app).delete(`/api/tasks/${parent.id}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ id: parent.id, deletedIds: [parent.id, child.id] });
    expect(service.getTask(parent.id)).toBeNull();
  });

  it("should return 404 for an unknown id", async () => {
    const res = await request(app).delete("/api/tasks/T-404");

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("NOT_FOUND");
  });
});
