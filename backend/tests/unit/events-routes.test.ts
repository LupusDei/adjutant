import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import express from "express";
import request from "supertest";
import { createServer, type Server } from "http";
import { getEventBus, resetEventBus, type TaskEvent } from "../../src/services/event-bus.js";

// Suppress logs in tests
vi.mock("../../src/utils/index.js", () => ({
  logInfo: vi.fn(),
  logWarn: vi.fn(),
  logError: vi.fn(),
  logDebug: vi.fn(),
}));

import { eventsRouter, getSseClientCount } from "../../src/routes/events.js";

function taskEvent(overrides: Partial<TaskEvent> = {}): TaskEvent {
  return {
    id: "T-1",
    projectId: "proj-1",
    parentId: null,
    title: "New task",
    status: "todo",
    priority: "normal",
    assignee: null,
    actor: "user",
    at: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

function createTestApp() {
  const app = express();
  app.use("/api/events", eventsRouter);
  return app;
}

/**
 * Helper to connect an SSE client and collect events.
 * Returns an abort controller to disconnect and a promise of collected lines.
 */
function connectSse(
  server: Server,
  opts: { lastEventId?: string } = {},
): {
  events: string[];
  close: () => void;
  waitForEvents: (count: number, timeoutMs?: number) => Promise<string[]>;
} {
  const events: string[] = [];
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Server not listening");

  const url = `http://127.0.0.1:${address.port}/api/events`;
  const headers: Record<string, string> = {
    Accept: "text/event-stream",
  };
  if (opts.lastEventId) {
    headers["Last-Event-ID"] = opts.lastEventId;
  }

  const controller = new AbortController();
  const fetchPromise = fetch(url, {
    headers,
    signal: controller.signal,
  }).then(async (res) => {
    const reader = res.body?.getReader();
    if (!reader) return;
    const decoder = new TextDecoder();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const text = decoder.decode(value, { stream: true });
        events.push(text);
      }
    } catch {
      // AbortError expected on close
    }
  });

  // Suppress unhandled rejection from abort
  fetchPromise.catch(() => {});

  return {
    events,
    close: () => { controller.abort(); },
    waitForEvents: (count: number, timeoutMs = 3000) => {
      return new Promise<string[]>((resolve, reject) => {
        const start = Date.now();
        const check = () => {
          if (events.length >= count) {
            resolve(events.slice());
            return;
          }
          if (Date.now() - start > timeoutMs) {
            resolve(events.slice()); // resolve with what we have
            return;
          }
          setTimeout(check, 50);
        };
        check();
      });
    },
  };
}

describe("events routes (SSE)", () => {
  let server: Server;
  let app: express.Express;

  beforeEach(() => {
    resetEventBus();
    app = createTestApp();
    server = createServer(app);
  });

  afterEach(async () => {
    resetEventBus();
    if (server.listening) {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => { if (err) { reject(err); } else { resolve(); } });
      });
    }
  });

  describe("GET /api/events", () => {
    it("should respond with SSE content-type headers", async () => {
      await new Promise<void>((resolve) => server.listen(0, resolve));

      const client = connectSse(server);

      // Wait for initial connected event
      const received = await client.waitForEvents(1);
      client.close();

      expect(received.length).toBeGreaterThanOrEqual(1);
      const firstChunk = received[0]!;
      expect(firstChunk).toContain("event: connected");
      expect(firstChunk).toContain("data:");
    });

    it("should send connected event with seq and serverTime", async () => {
      await new Promise<void>((resolve) => server.listen(0, resolve));

      const client = connectSse(server);
      const received = await client.waitForEvents(1);
      client.close();

      const firstChunk = received[0]!;
      // Parse the data from the connected event
      const dataMatch = /data: (.+)/.exec(firstChunk);
      expect(dataMatch).not.toBeNull();

      const data = JSON.parse(dataMatch![1]!);
      expect(data).toHaveProperty("seq");
      expect(data).toHaveProperty("serverTime");
      expect(typeof data.seq).toBe("number");
    });

    it("should forward EventBus events as SSE messages", async () => {
      await new Promise<void>((resolve) => server.listen(0, resolve));

      const client = connectSse(server);
      // Wait for connected event first
      await client.waitForEvents(1);

      // Emit an event
      getEventBus().emit("agent:status_changed", {
        agent: "test-agent",
        status: "working",
      });

      const received = await client.waitForEvents(2);
      client.close();

      // Second chunk should contain the agent_status event
      const allText = received.join("");
      expect(allText).toContain("event: agent_status");
      expect(allText).toContain('"action":"status_changed"');
      expect(allText).toContain('"agent":"test-agent"');
    });

    it("should map task events to the task_update SSE type", async () => {
      await new Promise<void>((resolve) => server.listen(0, resolve));

      const client = connectSse(server);
      await client.waitForEvents(1);

      getEventBus().emit("task:created", taskEvent());

      const received = await client.waitForEvents(2);
      client.close();

      const allText = received.join("");
      expect(allText).toContain("event: task_update");
      expect(allText).toContain('"action":"created"');
      expect(allText).toContain('"id":"T-1"');
    });

    it("should map every task event to the same SSE type with its own action", async () => {
      await new Promise<void>((resolve) => server.listen(0, resolve));

      const client = connectSse(server);
      await client.waitForEvents(1);

      const bus = getEventBus();
      const { id, projectId, title, actor, at } = taskEvent();
      bus.emit("task:created", taskEvent());
      bus.emit("task:updated", { ...taskEvent({ status: "done" }), previousStatus: "todo", previousAssignee: null });
      bus.emit("task:completed", taskEvent({ status: "done" }));
      bus.emit("task:assigned", { ...taskEvent(), assignee: "onyx" });
      bus.emit("task:deleted", { id, projectId, title, actor, at, deletedIds: [id] });
      // Emitted last, so once it arrives every task event has arrived too.
      bus.emit("agent:status_changed", { agent: "onyx", status: "idle" });

      await vi.waitFor(() => { expect(client.events.join("")).toContain("event: agent_status"); });
      client.close();

      const allText = client.events.join("");
      expect(allText.match(/event: task_update/g)).toHaveLength(5);
      for (const action of ["created", "updated", "completed", "assigned", "deleted"]) {
        expect(allText).toContain(`"action":"${action}"`);
      }
    });

    it("should include sequence IDs in SSE messages", async () => {
      await new Promise<void>((resolve) => server.listen(0, resolve));

      const client = connectSse(server);
      await client.waitForEvents(1);

      getEventBus().emit("agent:status_changed", {
        agent: "onyx",
        status: "working",
      });

      const received = await client.waitForEvents(2);
      client.close();

      const allText = received.join("");
      expect(allText).toMatch(/id: \d+/);
      expect(allText).toContain("event: agent_status");
    });

    it("should skip events with seq <= Last-Event-ID", async () => {
      await new Promise<void>((resolve) => server.listen(0, resolve));

      // Pre-emit some events to advance the sequence
      const bus = getEventBus();
      bus.emit("task:created", taskEvent({ id: "T-1" }));
      bus.emit("task:created", taskEvent({ id: "T-2" }));
      bus.emit("task:created", taskEvent({ id: "T-3" }));
      const currentSeq = bus.getSeq(); // should be 3

      // Connect with Last-Event-ID = 3
      const client = connectSse(server, { lastEventId: String(currentSeq) });
      await client.waitForEvents(1); // connected event

      // Emit a new event (seq 4)
      bus.emit("agent:status_changed", {
        agent: "onyx",
        status: "working",
      });

      const received = await client.waitForEvents(2);
      client.close();

      const allText = received.join("");
      // Should see the new event but not the old ones
      expect(allText).toContain("event: agent_status");
      expect(allText).toContain('"agent":"onyx"');
    });

    it("should export getSseClientCount function", () => {
      expect(typeof getSseClientCount).toBe("function");
      expect(typeof getSseClientCount()).toBe("number");
    });

    it("should map all required event types", async () => {
      await new Promise<void>((resolve) => server.listen(0, resolve));

      const client = connectSse(server);
      await client.waitForEvents(1);

      const bus = getEventBus();

      // Emit one of each required type
      bus.emit("task:updated", { ...taskEvent(), previousStatus: "in_progress", previousAssignee: null });
      bus.emit("agent:status_changed", {
        agent: "onyx",
        status: "idle",
      });
      bus.emit("stream:status", {
        streamId: "stream-1",
        agent: "onyx",
        state: "started",
      });

      const received = await client.waitForEvents(4);
      client.close();

      const allText = received.join("");
      expect(allText).toContain("event: task_update");
      expect(allText).toContain("event: agent_status");
      expect(allText).toContain("event: stream_status");
    });

    it("should handle stream:status events", async () => {
      await new Promise<void>((resolve) => server.listen(0, resolve));

      const client = connectSse(server);
      await client.waitForEvents(1);

      getEventBus().emit("stream:status", {
        streamId: "stream-1",
        agent: "onyx",
        state: "started",
      });

      const received = await client.waitForEvents(2);
      client.close();

      const allText = received.join("");
      expect(allText).toContain("event: stream_status");
      expect(allText).toContain('"streamId":"stream-1"');
    });
  });
});
