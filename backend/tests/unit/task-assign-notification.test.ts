import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import Database from "better-sqlite3";

vi.mock("../../src/utils/index.js", () => ({
  logInfo: vi.fn(),
  logWarn: vi.fn(),
  logError: vi.fn(),
  logDebug: vi.fn(),
}));

const { mockGetSessionBridge, mockWsBroadcast } = vi.hoisted(() => ({
  mockGetSessionBridge: vi.fn(),
  mockWsBroadcast: vi.fn(),
}));
vi.mock("../../src/services/session-bridge.js", () => ({ getSessionBridge: mockGetSessionBridge }));
vi.mock("../../src/services/ws-server.js", () => ({ wsBroadcast: mockWsBroadcast }));

import { runMigrations } from "../../src/services/database.js";
import { resetEventBus } from "../../src/services/event-bus.js";
import { dmConversationId } from "../../src/services/conversation-store.js";
import { createMessageStore, type MessageStore } from "../../src/services/message-store.js";
import { createTaskStore } from "../../src/services/task-store.js";
import { createTaskService, type TaskService } from "../../src/services/task-service.js";
import { initTaskAssignNotification } from "../../src/services/task-assign-notification.js";

describe("task-assign-notification", () => {
  let db: Database.Database;
  let messages: MessageStore;
  let tasks: TaskService;
  const sendInput = vi.fn();
  const findByName = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    resetEventBus();
    sendInput.mockResolvedValue(true);
    findByName.mockReturnValue([]);
    mockGetSessionBridge.mockReturnValue({ registry: { findByName }, sendInput });

    db = new Database(":memory:");
    runMigrations(db);
    messages = createMessageStore(db);
    tasks = createTaskService({ taskStore: createTaskStore(db), wsBroadcast: vi.fn() });
    initTaskAssignNotification(messages);
  });

  afterEach(() => {
    resetEventBus();
    db.close();
  });

  it("should message an agent when the operator assigns it a task", () => {
    const task = tasks.createTask({ projectId: "proj-1", title: "Fix the login screen" });
    tasks.updateTask(task.id, { assignee: "raynor" });

    const sent = messages.getMessages({ conversationId: dmConversationId("user", "raynor") });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ agentId: "user", recipient: "raynor", role: "user" });
    expect(sent[0]!.body).toContain(`${task.id}: Fix the login screen`);
    expect(mockWsBroadcast).toHaveBeenCalledWith(
      expect.objectContaining({ type: "chat_message", from: "user", to: "raynor", id: sent[0]!.id }),
    );
  });

  it("should message an agent when a task is created already assigned", () => {
    tasks.createTask({ projectId: "proj-1", title: "Ship it", assignee: "raynor" });

    expect(messages.getMessages({ conversationId: dmConversationId("user", "raynor") })).toHaveLength(1);
  });

  it("should send the message as the agent who made the assignment", () => {
    tasks.createTask({ projectId: "proj-1", title: "Review", assignee: "raynor" }, "kerrigan");

    expect(messages.getMessages({ conversationId: dmConversationId("user", "raynor") })).toHaveLength(0);
    expect(messages.getMessages({ conversationId: dmConversationId("kerrigan", "raynor") })).toEqual([
      expect.objectContaining({ agentId: "kerrigan", recipient: "raynor", role: "agent" }),
    ]);
  });

  it("should inject the message into the agent's live session", async () => {
    findByName.mockReturnValue([{ id: "session-1", status: "idle" }]);

    tasks.createTask({ projectId: "proj-1", title: "Ship it", assignee: "raynor" });

    expect(findByName).toHaveBeenCalledWith("raynor");
    const [message] = messages.getMessages({ conversationId: dmConversationId("user", "raynor") });
    expect(sendInput).toHaveBeenCalledWith("session-1", message!.body);
    await vi.waitFor(() => {
      expect(messages.getMessage(message!.id)!.deliveryStatus).toBe("delivered");
    });
  });

  it("should still leave the message to be read when there is no session bridge", () => {
    mockGetSessionBridge.mockImplementation(() => { throw new Error("not initialized"); });

    tasks.createTask({ projectId: "proj-1", title: "Ship it", assignee: "raynor" });

    expect(messages.getMessages({ conversationId: dmConversationId("user", "raynor") })).toHaveLength(1);
  });

  it("should tell the operator plainly, without agent instructions, when a task is theirs", () => {
    const task = tasks.createTask({ projectId: "proj-1", title: "Renew the certificate", assignee: "user" }, "raynor");

    const [message] = messages.getMessages({ conversationId: dmConversationId("raynor", "user") });
    expect(message).toMatchObject({ agentId: "raynor", recipient: "user", role: "agent" });
    expect(message!.body).toBe(`I've assigned you ${task.id}: Renew the certificate`);
  });

  it.each([
    ["an agent assigns a task to itself", () => {
      tasks.createTask({ projectId: "proj-1", title: "Mine", assignee: "raynor" }, "raynor");
    }],
    ["the task is already done", () => {
      tasks.createTask({ projectId: "proj-1", title: "Finished", assignee: "raynor", status: "done" });
    }],
    ["a task changes without changing hands", () => {
      const { id } = tasks.createTask({ projectId: "proj-1", title: "Mine", assignee: "raynor" }, "raynor");
      tasks.updateTask(id, { status: "in_progress", priority: "high" });
    }],
    ["a task is unassigned", () => {
      const { id } = tasks.createTask({ projectId: "proj-1", title: "Mine", assignee: "raynor" }, "raynor");
      tasks.updateTask(id, { assignee: null });
    }],
  ])("should stay silent when %s", (_case, act) => {
    act();

    expect(messages.getMessages({})).toHaveLength(0);
    expect(mockWsBroadcast).not.toHaveBeenCalled();
  });
});
