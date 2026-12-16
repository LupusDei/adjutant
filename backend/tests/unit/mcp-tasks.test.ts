/**
 * Tests for the task MCP tools: create_task, update_task, complete_task,
 * list_tasks, get_task.
 *
 * The tools are called through a real MCP client connected to a real McpServer over
 * the SDK's in-memory transport, backed by the real TaskService and an in-memory
 * database. Only session → agent / project resolution is faked, because that lives
 * in the HTTP transport layer. So these tests cover what an agent experiences:
 * argument validation, identity, project scoping, and the shape of the result.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import Database from "better-sqlite3";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

const PROJECT_A = "11111111-aaaa-4aaa-8aaa-111111111111";
const PROJECT_B = "22222222-bbbb-4bbb-8bbb-222222222222";

/** Which agent / project each fake MCP session belongs to. */
const SESSIONS: Record<string, { agentId?: string; projectId?: string }> = {
  "sess-raynor": { agentId: "raynor", projectId: PROJECT_A },
  "sess-no-project": { agentId: "drifter" },
  "sess-unknown": {},
};

vi.mock("../../src/services/mcp-server.js", () => ({
  getAgentBySession: (sessionId: string) => SESSIONS[sessionId]?.agentId,
  resolveToolProjectContext: (explicit: string | undefined, sessionId: string | undefined) => {
    const projectId = explicit ?? (sessionId ? SESSIONS[sessionId]?.projectId : undefined);
    if (projectId !== PROJECT_A && projectId !== PROJECT_B) return undefined;
    return { projectId, projectName: "test", projectPath: "/tmp/test" };
  },
}));

import { runMigrations } from "../../src/services/database.js";
import { resetEventBus } from "../../src/services/event-bus.js";
import { registerTaskTools } from "../../src/services/mcp-tools/tasks.js";
import { createTaskService, type TaskService } from "../../src/services/task-service.js";
import { createTaskStore } from "../../src/services/task-store.js";

let db: Database.Database;
let service: TaskService;
let openClients: Client[];

interface ToolResult {
  isError: boolean;
  text: string;
  /** Parsed JSON payload. Only valid when the tool returned JSON. */
  json: () => Record<string, unknown>;
}

async function connect(sessionId: string): Promise<Client> {
  const server = new McpServer({ name: "adjutant-test", version: "0.0.0" });
  registerTaskTools(server, service);
  const client = new Client({ name: "test-agent", version: "0.0.0" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  serverTransport.sessionId = sessionId;
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  openClients.push(client);
  return client;
}

async function call(
  name: string,
  args: Record<string, unknown>,
  sessionId = "sess-raynor",
): Promise<ToolResult> {
  const client = await connect(sessionId);
  const result = await client.callTool({ name, arguments: args });
  const text = (result.content as { type: string; text: string }[])[0]?.text ?? "";
  return {
    isError: result.isError === true,
    text,
    json: () => JSON.parse(text) as Record<string, unknown>,
  };
}

beforeEach(() => {
  resetEventBus();
  db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  runMigrations(db);
  service = createTaskService({ taskStore: createTaskStore(db), wsBroadcast: () => undefined });
  openClients = [];
});

afterEach(async () => {
  await Promise.all(openClients.map((c) => c.close()));
  db.close();
  resetEventBus();
});

// ============================================================================
// Registration
// ============================================================================

describe("registerTaskTools", () => {
  it("should expose exactly the task tools, each with a description", async () => {
    const client = await connect("sess-raynor");

    const { tools } = await client.listTools();

    expect(tools.map((t) => t.name).sort()).toEqual([
      "complete_task",
      "create_task",
      "get_task",
      "list_tasks",
      "update_task",
    ]);
    for (const tool of tools) expect(tool.description?.length ?? 0).toBeGreaterThan(10);
  });
});

// ============================================================================
// create_task
// ============================================================================

describe("create_task", () => {
  it("should create a task in the session's project, attributed to the calling agent", async () => {
    const res = await call("create_task", { title: "Write migration", priority: "high" });

    expect(res.isError).toBe(false);
    expect(res.json()).toMatchObject({
      id: "T-1",
      title: "Write migration",
      status: "todo",
      priority: "high",
      projectId: PROJECT_A,
    });
    expect(service.getTask("T-1")?.createdBy).toBe("raynor");
  });

  it("should create in another project when projectId is given", async () => {
    const res = await call("create_task", { title: "Elsewhere", projectId: PROJECT_B });

    expect(res.json()["projectId"]).toBe(PROJECT_B);
  });

  it("should assign the task to the caller when assignee is 'me'", async () => {
    await call("create_task", { title: "Mine", assignee: "me" });

    expect(service.getTask("T-1")?.assignee).toBe("raynor");
  });

  it("should return an error when the session has no project and none is given", async () => {
    const res = await call("create_task", { title: "Nowhere" }, "sess-no-project");

    expect(res.isError).toBe(true);
    expect(res.json()["error"]).toContain("adjutant init");
    expect(service.listTasks({ status: "all" })).toEqual([]);
  });

  it("should say so when there is no project with the given id", async () => {
    const res = await call("create_task", { title: "Nowhere", projectId: "shop" });

    expect(res.isError).toBe(true);
    expect(res.json()["error"]).toBe('There is no project with the id "shop".');
  });

  it("should return an error when the calling agent cannot be identified", async () => {
    const res = await call("create_task", { title: "Ghost", projectId: PROJECT_A }, "sess-unknown");

    expect(res.isError).toBe(true);
    expect(res.json()["error"]).toMatch(/identity/i);
    expect(service.listTasks({ status: "all" })).toEqual([]);
  });

  it("should reject a call without a title", async () => {
    const res = await call("create_task", { description: "no title" });

    expect(res.isError).toBe(true);
    expect(res.text).toMatch(/title/);
  });

  it("should surface a validation error from the service", async () => {
    const res = await call("create_task", { title: "Sub", parentId: "T-404" });

    expect(res.isError).toBe(true);
    expect(res.json()["error"]).toMatch(/T-404 not found/);
  });
});

// ============================================================================
// update_task
// ============================================================================

describe("update_task", () => {
  it("should update the fields given and attribute the change to the caller", async () => {
    const updates: string[] = [];
    const { getEventBus } = await import("../../src/services/event-bus.js");
    getEventBus().on("task:updated", (e) => updates.push(e.actor));
    service.createTask({ projectId: PROJECT_A, title: "x" });

    const res = await call("update_task", { id: "T-1", status: "in_progress", assignee: "me" });

    expect(res.isError).toBe(false);
    expect(res.json()).toMatchObject({ id: "T-1", status: "in_progress", assignee: "raynor" });
    expect(updates).toEqual(["raynor"]);
  });

  it("should start the parent along with its subtask without reporting it as completed work", async () => {
    service.createTask({ projectId: PROJECT_A, title: "parent" });
    service.createTask({ projectId: PROJECT_A, title: "child", parentId: "T-1" });

    const res = await call("update_task", { id: "T-2", status: "in_progress" });

    expect(res.json()).not.toHaveProperty("completedSubtasks");
    expect(service.getTask("T-1")?.status).toBe("in_progress");
  });

  it("should unassign when assignee is an empty string", async () => {
    service.createTask({ projectId: PROJECT_A, title: "x", assignee: "kerrigan" });

    await call("update_task", { id: "T-1", assignee: "" });

    expect(service.getTask("T-1")?.assignee).toBeNull();
  });

  it("should move a subtask back to the top level when parentId is 'none'", async () => {
    service.createTask({ projectId: PROJECT_A, title: "parent" });
    service.createTask({ projectId: PROJECT_A, title: "child", parentId: "T-1" });

    await call("update_task", { id: "T-2", parentId: "none" });

    expect(service.getTask("T-2")?.parentId).toBeNull();
  });

  it("should return an error for an unknown task", async () => {
    const res = await call("update_task", { id: "T-404", title: "nope" });

    expect(res.isError).toBe(true);
    expect(res.json()["error"]).toMatch(/not found/i);
  });

  it("should return an error when nothing to change is given", async () => {
    service.createTask({ projectId: PROJECT_A, title: "x" });

    const res = await call("update_task", { id: "T-1" });

    expect(res.isError).toBe(true);
    expect(res.json()["error"]).toMatch(/at least one field/i);
  });

  it("should reject a status the tracker does not have", async () => {
    service.createTask({ projectId: PROJECT_A, title: "x" });

    const res = await call("update_task", { id: "T-1", status: "closed" });

    expect(res.isError).toBe(true);
    expect(service.getTask("T-1")?.status).toBe("todo");
  });
});

// ============================================================================
// complete_task
// ============================================================================

describe("complete_task", () => {
  it("should mark the task done", async () => {
    service.createTask({ projectId: PROJECT_A, title: "x" });

    const res = await call("complete_task", { id: "t-1" });

    expect(res.isError).toBe(false);
    expect(res.json()).toMatchObject({ id: "T-1", status: "done" });
    expect(service.getTask("T-1")?.completedAt).not.toBeNull();
  });

  it("should report the open subtasks it completed along the way", async () => {
    service.createTask({ projectId: PROJECT_A, title: "parent" });
    service.createTask({ projectId: PROJECT_A, title: "open", parentId: "T-1" });
    service.createTask({ projectId: PROJECT_A, title: "already done", parentId: "T-1", status: "done" });

    const res = await call("complete_task", { id: "T-1" });

    expect(res.json()["completedSubtasks"]).toEqual(["T-2"]);
  });

  it("should return an error for an unknown task", async () => {
    const res = await call("complete_task", { id: "T-404" });

    expect(res.isError).toBe(true);
    expect(res.json()["error"]).toMatch(/not found/i);
  });

  it("should return an error when the calling agent cannot be identified", async () => {
    service.createTask({ projectId: PROJECT_A, title: "x" });

    const res = await call("complete_task", { id: "T-1" }, "sess-unknown");

    expect(res.isError).toBe(true);
    expect(service.getTask("T-1")?.status).toBe("todo");
  });
});

// ============================================================================
// list_tasks
// ============================================================================

describe("list_tasks", () => {
  it("should list the session project's open tasks in a compact form", async () => {
    service.createTask({ projectId: PROJECT_A, title: "parent", description: "long text" });
    service.createTask({ projectId: PROJECT_A, title: "child", parentId: "T-1", status: "done" });
    service.createTask({ projectId: PROJECT_B, title: "other project" });

    const res = await call("list_tasks", {});

    const payload = res.json() as { total: number; tasks: Record<string, unknown>[] };
    expect(payload.total).toBe(1);
    expect(payload.tasks).toEqual([
      { id: "T-1", title: "parent", status: "todo", priority: "normal", subtasks: "1/1" },
    ]);
    // Descriptions are left to get_task: a list must stay cheap to read.
    expect(res.text).not.toContain("long text");
  });

  it("should filter to the caller's own tasks when assignee is 'me'", async () => {
    service.createTask({ projectId: PROJECT_A, title: "mine", assignee: "raynor" });
    service.createTask({ projectId: PROJECT_A, title: "theirs", assignee: "kerrigan" });

    const res = await call("list_tasks", { assignee: "me" });

    const payload = res.json() as { tasks: { title: string }[] };
    expect(payload.tasks.map((t) => t.title)).toEqual(["mine"]);
  });

  it("should cover every project when allProjects is true, and say which each is in", async () => {
    service.createTask({ projectId: PROJECT_A, title: "a" });
    service.createTask({ projectId: PROJECT_B, title: "b" });

    const res = await call("list_tasks", { allProjects: true });

    const payload = res.json() as { tasks: { title: string; projectId: string }[] };
    expect(payload.tasks.map((t) => [t.title, t.projectId])).toEqual([
      ["a", PROJECT_A],
      ["b", PROJECT_B],
    ]);
  });

  it("should return an empty list rather than an error when nothing matches", async () => {
    const res = await call("list_tasks", { search: "nothing like this" });

    expect(res.isError).toBe(false);
    expect(res.json()).toEqual({ total: 0, tasks: [] });
  });

  it("should return an error when the session has no project and allProjects is not set", async () => {
    const res = await call("list_tasks", {}, "sess-no-project");

    expect(res.isError).toBe(true);
    expect(res.json()["error"]).toMatch(/project/i);
  });

  it("should reject an unknown status filter", async () => {
    const res = await call("list_tasks", { status: "closed" });

    expect(res.isError).toBe(true);
  });
});

// ============================================================================
// get_task
// ============================================================================

describe("get_task", () => {
  it("should return the full task with its subtasks", async () => {
    service.createTask({ projectId: PROJECT_A, title: "parent", description: "the whole story" });
    service.createTask({ projectId: PROJECT_A, title: "child", parentId: "T-1", assignee: "kerrigan" });

    const res = await call("get_task", { id: "T-1" });

    const task = res.json();
    expect(task).toMatchObject({ id: "T-1", description: "the whole story", createdBy: "user" });
    expect(task["subtasks"]).toEqual([
      { id: "T-2", title: "child", status: "todo", priority: "normal", assignee: "kerrigan" },
    ]);
  });

  it("should return an error for an unknown task", async () => {
    const res = await call("get_task", { id: "T-404" });

    expect(res.isError).toBe(true);
    expect(res.json()["error"]).toBe("Task T-404 not found");
  });
});
