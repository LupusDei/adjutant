/**
 * Sending a direct message to an agent: it is stored and shown at once, and the agent's open
 * Claude Code sessions get it through their hooks, at the next stop or right away when idle.
 *
 * The stores and the session service are real, on an in-memory database; the session hooks are
 * the ones in tests/fixtures/claude-hooks.json.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mockWsBroadcast = vi.fn();
vi.mock("../../src/services/ws-server.js", () => ({
  wsBroadcast: (...args: unknown[]) => mockWsBroadcast(...args),
}));

import { createClaudeSessionStore } from "../../src/services/claude-session-store.js";
import {
  createClaudeSessionService,
  setClaudeSessionService,
  type ClaudeSessionService,
  type HookInput,
} from "../../src/services/claude-session-service.js";
import { runMigrations } from "../../src/services/database.js";
import { deliverDirectMessage, deliverDirectMessageAwaited } from "../../src/services/direct-message-delivery.js";
import { createEventStore, type EventStore } from "../../src/services/event-store.js";
import { createMessageStore, type MessageStore } from "../../src/services/message-store.js";

const HOOKS = JSON.parse(readFileSync(join(__dirname, "../fixtures/claude-hooks.json"), "utf-8")) as Record<
  string,
  HookInput
>;
const hook = (name: string, changes: Partial<HookInput> = {}): HookInput => ({ ...HOOKS[name]!, ...changes });

let db: Database.Database;
let messages: MessageStore;
let events: EventStore;
let sessions: ClaudeSessionService;

beforeEach(() => {
  vi.clearAllMocks();
  db = new Database(":memory:");
  runMigrations(db);
  messages = createMessageStore(db);
  events = createEventStore(db);
  sessions = createClaudeSessionService({
    store: createClaudeSessionStore(db),
    messageStore: messages,
    projectAt: () => undefined,
    isAlive: () => true,
  });
  setClaudeSessionService(sessions);
});

afterEach(() => {
  setClaudeSessionService(undefined);
  db.close();
});

function openSession(id: string, pid: number, agentName: string): void {
  sessions.handleHook(hook("SessionStart", { session_id: id }), { pid, agentName });
}

describe("deliverDirectMessage", () => {
  it("stores the message in the DM conversation and returns its envelope", () => {
    const result = deliverDirectMessage({ store: messages }, { from: "user", to: "kerrigan", body: "hi", role: "user" });

    const stored = messages.getMessage(result.messageId);
    expect(stored).toMatchObject({ agentId: "user", recipient: "kerrigan", body: "hi", role: "user" });
    expect(result.conversationId).toBe(stored?.conversationId);
    expect(result.timestamp).toBe(stored?.createdAt);
  });

  it("shows the message in the apps at once", () => {
    const result = deliverDirectMessage({ store: messages }, { from: "user", to: "kerrigan", body: "hi", role: "user" });

    expect(mockWsBroadcast).toHaveBeenCalledWith(
      expect.objectContaining({ type: "chat_message", id: result.messageId, from: "user", to: "kerrigan", body: "hi" }),
    );
  });

  it("counts the open sessions of the agent, which get the message through their hooks", () => {
    openSession("s-1", 101, "kerrigan");
    openSession("s-2", 102, "kerrigan");
    openSession("s-3", 103, "raynor");

    const result = deliverDirectMessage({ store: messages }, { from: "user", to: "kerrigan", body: "hi", role: "user" });

    expect(result).toMatchObject({ deliveredToSessions: 2, sessionsFound: 2 });
  });

  it("leaves the message pending until a session's hook has handed it over", () => {
    openSession("s-1", 101, "kerrigan");

    const result = deliverDirectMessage({ store: messages }, { from: "user", to: "kerrigan", body: "hi", role: "user" });
    expect(messages.getMessage(result.messageId)?.deliveryStatus).toBe("pending");

    const reply = sessions.handleHook(hook("Stop", { session_id: "s-1" }), { pid: 101 });
    expect(reply).toMatchObject({ decision: "block" });
    expect(messages.getMessage(result.messageId)?.deliveryStatus).toBe("delivered");
  });

  it("counts no session for an agent without an open one, and still stores the message", () => {
    openSession("s-1", 101, "kerrigan");
    sessions.handleHook(hook("SessionEnd", { session_id: "s-1" }), { pid: 101 });

    const result = deliverDirectMessage({ store: messages }, { from: "user", to: "kerrigan", body: "hi", role: "user" });

    expect(result).toMatchObject({ deliveredToSessions: 0, sessionsFound: 0 });
    expect(messages.getMessage(result.messageId)).toBeDefined();
  });

  it("counts no session, without failing, before the session service exists", () => {
    setClaudeSessionService(undefined);

    const result = deliverDirectMessage({ store: messages }, { from: "user", to: "kerrigan", body: "hi", role: "user" });

    expect(result).toMatchObject({ deliveredToSessions: 0, sessionsFound: 0 });
  });

  it("adds a message_sent event only when asked to", () => {
    deliverDirectMessage({ store: messages, eventStore: events }, { from: "user", to: "a", body: "1", role: "user" });
    expect(events.getEvents({ eventType: "message_sent" })).toHaveLength(0);

    deliverDirectMessage(
      { store: messages, eventStore: events },
      { from: "user", to: "a", body: "2", role: "user", emitEvent: true },
    );
    expect(events.getEvents({ eventType: "message_sent" })).toHaveLength(1);
  });
});

describe("deliverDirectMessageAwaited", () => {
  it("answers like deliverDirectMessage, for callers that await", async () => {
    openSession("s-1", 101, "kerrigan");

    const result = await deliverDirectMessageAwaited(
      { store: messages },
      { from: "raynor", to: "kerrigan", body: "hi", role: "agent" },
    );

    expect(result).toMatchObject({ deliveredToSessions: 1, sessionsFound: 1 });
    expect(messages.getMessage(result.messageId)?.recipient).toBe("kerrigan");
  });
});
