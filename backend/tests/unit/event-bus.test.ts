import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  getEventBus,
  resetEventBus,
  type EventName,
  type TaskEvent,
  type TaskUpdatedEvent,
} from "../../src/services/event-bus.js";

// Suppress EventBus initialization log
vi.mock("../../src/utils/index.js", () => ({
  logInfo: vi.fn(),
  logWarn: vi.fn(),
  logError: vi.fn(),
  logDebug: vi.fn(),
}));

function taskEvent(overrides: Partial<TaskEvent> = {}): TaskEvent {
  return {
    id: "T-1",
    projectId: "proj-1",
    parentId: null,
    title: "Test",
    status: "todo",
    priority: "normal",
    assignee: null,
    actor: "user",
    at: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

function taskUpdatedEvent(overrides: Partial<TaskUpdatedEvent> = {}): TaskUpdatedEvent {
  return { ...taskEvent(), previousStatus: "todo", previousAssignee: null, ...overrides };
}

describe("EventBus", () => {
  beforeEach(() => {
    resetEventBus();
  });

  describe("singleton", () => {
    it("should return the same instance on subsequent calls", () => {
      const bus1 = getEventBus();
      const bus2 = getEventBus();
      expect(bus1).toBe(bus2);
    });

    it("should return a new instance after reset", () => {
      const bus1 = getEventBus();
      resetEventBus();
      const bus2 = getEventBus();
      expect(bus1).not.toBe(bus2);
    });
  });

  describe("emit and on", () => {
    it("should deliver typed events to specific listeners", () => {
      const bus = getEventBus();
      const handler = vi.fn();

      bus.on("task:created", handler);
      bus.emit("task:created", taskEvent());

      expect(handler).toHaveBeenCalledOnce();
      expect(handler).toHaveBeenCalledWith(
        expect.objectContaining({ id: "T-1", title: "Test" }),
        1, // seq
      );
    });

    it("should not deliver events to wrong listener", () => {
      const bus = getEventBus();
      const handler = vi.fn();

      bus.on("mode:changed", handler);
      bus.emit("task:created", taskEvent());

      expect(handler).not.toHaveBeenCalled();
    });

    it("should support multiple listeners on same event", () => {
      const bus = getEventBus();
      const handler1 = vi.fn();
      const handler2 = vi.fn();

      bus.on("task:created", handler1);
      bus.on("task:created", handler2);
      bus.emit("task:created", taskEvent());

      expect(handler1).toHaveBeenCalledOnce();
      expect(handler2).toHaveBeenCalledOnce();
    });
  });

  describe("onAny (wildcard)", () => {
    it("should receive all events with event name", () => {
      const bus = getEventBus();
      const handler = vi.fn();

      bus.onAny(handler);
      bus.emit("task:created", taskEvent());
      bus.emit("agent:status_changed", {
        agent: "onyx",
        status: "working",
        activity: "testing",
      });

      expect(handler).toHaveBeenCalledTimes(2);
      expect(handler).toHaveBeenNthCalledWith(
        1,
        "task:created",
        expect.objectContaining({ id: "T-1" }),
        1,
      );
      expect(handler).toHaveBeenNthCalledWith(
        2,
        "agent:status_changed",
        expect.objectContaining({ agent: "onyx" }),
        2,
      );
    });
  });

  describe("sequence numbers", () => {
    it("should start at 0", () => {
      const bus = getEventBus();
      expect(bus.getSeq()).toBe(0);
    });

    it("should increment monotonically with each emit", () => {
      const bus = getEventBus();

      bus.emit("task:updated", taskUpdatedEvent({ id: "T-1" }));
      expect(bus.getSeq()).toBe(1);

      bus.emit("task:updated", taskUpdatedEvent({ id: "T-2" }));
      expect(bus.getSeq()).toBe(2);

      bus.emit("task:updated", taskUpdatedEvent({ id: "T-3" }));
      expect(bus.getSeq()).toBe(3);
    });

    it("should pass correct seq to handlers", () => {
      const bus = getEventBus();
      const handler = vi.fn();

      bus.on("task:updated", handler);
      bus.emit("task:updated", taskUpdatedEvent({ id: "T-1" }));
      bus.emit("task:updated", taskUpdatedEvent({ id: "T-2" }));

      expect(handler).toHaveBeenNthCalledWith(1, expect.anything(), 1);
      expect(handler).toHaveBeenNthCalledWith(2, expect.anything(), 2);
    });
  });

  describe("off (unsubscribe)", () => {
    it("should stop delivering events after off", () => {
      const bus = getEventBus();
      const handler = vi.fn();

      bus.on("power:state_changed", handler);
      bus.emit("power:state_changed", { state: "running" });
      expect(handler).toHaveBeenCalledOnce();

      bus.off("power:state_changed", handler);
      bus.emit("power:state_changed", { state: "stopped" });
      expect(handler).toHaveBeenCalledOnce(); // still 1
    });

    it("should stop delivering wildcard events after offAny", () => {
      const bus = getEventBus();
      const handler = vi.fn();

      bus.onAny(handler);
      bus.emit("task:updated", taskUpdatedEvent({ id: "T-1" }));
      expect(handler).toHaveBeenCalledOnce();

      bus.offAny(handler);
      bus.emit("task:updated", taskUpdatedEvent({ id: "T-2" }));
      expect(handler).toHaveBeenCalledOnce(); // still 1
    });
  });

  describe("listenerCounts", () => {
    it("should report wildcard listeners", () => {
      const bus = getEventBus();
      const handler = vi.fn();

      bus.onAny(handler);
      const counts = bus.listenerCounts();
      expect(counts["*"]).toBe(1);
    });

    it("should report specific event listeners", () => {
      const bus = getEventBus();

      bus.on("task:created", vi.fn());
      bus.on("task:created", vi.fn());
      bus.on("task:completed", vi.fn());

      const counts = bus.listenerCounts();
      expect(counts["task:created"]).toBe(2);
      expect(counts["task:completed"]).toBe(1);
    });

    it("should omit events with zero listeners", () => {
      const bus = getEventBus();
      const counts = bus.listenerCounts();

      // Only "*" key should be present (with 0)
      const nonWildcardKeys = Object.keys(counts).filter((k) => k !== "*");
      expect(nonWildcardKeys).toHaveLength(0);
    });
  });

  describe("task:assigned event", () => {
    const assigned = { ...taskEvent({ id: "T-3" }), assignee: "engineer-1" };

    it("should emit and receive task:assigned events", () => {
      const bus = getEventBus();
      const handler = vi.fn();

      bus.on("task:assigned", handler);
      bus.emit("task:assigned", assigned);

      expect(handler).toHaveBeenCalledOnce();
      expect(handler).toHaveBeenCalledWith(assigned, 1);
    });

    it("should include task:assigned in wildcard subscription", () => {
      const bus = getEventBus();
      const handler = vi.fn();

      bus.onAny(handler);
      bus.emit("task:assigned", assigned);

      expect(handler).toHaveBeenCalledOnce();
      expect(handler).toHaveBeenCalledWith("task:assigned", assigned, 1);
    });

    it("should include task:assigned in listener counts", () => {
      const bus = getEventBus();

      bus.on("task:assigned", vi.fn());
      const counts = bus.listenerCounts();

      expect(counts["task:assigned"]).toBe(1);
    });
  });

  describe("correction:detected event", () => {
    it("should emit and receive correction:detected events", () => {
      const bus = getEventBus();
      const handler = vi.fn();

      bus.on("correction:detected", handler);
      bus.emit("correction:detected", {
        messageId: "msg-123",
        from: "user",
        pattern: "no, actually",
        body: "No, actually you should use SQLite here",
      });

      expect(handler).toHaveBeenCalledOnce();
      expect(handler).toHaveBeenCalledWith(
        {
          messageId: "msg-123",
          from: "user",
          pattern: "no, actually",
          body: "No, actually you should use SQLite here",
        },
        1, // seq
      );
    });

    it("should include correction:detected in wildcard subscription", () => {
      const bus = getEventBus();
      const handler = vi.fn();

      bus.onAny(handler);
      bus.emit("correction:detected", {
        messageId: "msg-456",
        from: "user",
        pattern: "that's wrong",
        body: "That's wrong, use a mutex instead",
      });

      expect(handler).toHaveBeenCalledOnce();
      expect(handler).toHaveBeenCalledWith(
        "correction:detected",
        {
          messageId: "msg-456",
          from: "user",
          pattern: "that's wrong",
          body: "That's wrong, use a mutex instead",
        },
        1, // seq
      );
    });

    it("should include correction:detected in listener counts", () => {
      const bus = getEventBus();

      bus.on("correction:detected", vi.fn());
      const counts = bus.listenerCounts();

      expect(counts["correction:detected"]).toBe(1);
    });
  });

  describe("learning:created event", () => {
    it("should emit and receive learning:created events", () => {
      const bus = getEventBus();
      const handler = vi.fn();

      bus.on("learning:created", handler);
      bus.emit("learning:created", {
        learningId: 42,
        category: "correction",
        topic: "database",
        sourceType: "user_correction",
      });

      expect(handler).toHaveBeenCalledOnce();
      expect(handler).toHaveBeenCalledWith(
        {
          learningId: 42,
          category: "correction",
          topic: "database",
          sourceType: "user_correction",
        },
        1, // seq
      );
    });

    it("should include learning:created in wildcard subscription", () => {
      const bus = getEventBus();
      const handler = vi.fn();

      bus.onAny(handler);
      bus.emit("learning:created", {
        learningId: 7,
        category: "preference",
        topic: "architecture",
        sourceType: "task_outcome",
      });

      expect(handler).toHaveBeenCalledOnce();
      expect(handler).toHaveBeenCalledWith(
        "learning:created",
        {
          learningId: 7,
          category: "preference",
          topic: "architecture",
          sourceType: "task_outcome",
        },
        1, // seq
      );
    });

    it("should include learning:created in listener counts", () => {
      const bus = getEventBus();

      bus.on("learning:created", vi.fn());
      const counts = bus.listenerCounts();

      expect(counts["learning:created"]).toBe(1);
    });
  });

  describe("build:failed event", () => {
    it("should emit and receive build:failed events", () => {
      const bus = getEventBus();
      const handler = vi.fn();

      bus.on("build:failed", handler);
      bus.emit("build:failed", {
        agentId: "engineer-1",
        exitCode: 1,
        errorOutput: "error TS2345: Argument of type 'string' is not assignable",
        streamId: "stream-42",
      });

      expect(handler).toHaveBeenCalledOnce();
      expect(handler).toHaveBeenCalledWith(
        {
          agentId: "engineer-1",
          exitCode: 1,
          errorOutput: "error TS2345: Argument of type 'string' is not assignable",
          streamId: "stream-42",
        },
        1,
      );
    });

    it("should include build:failed in wildcard subscription", () => {
      const bus = getEventBus();
      const handler = vi.fn();

      bus.onAny(handler);
      bus.emit("build:failed", {
        agentId: "engineer-2",
        exitCode: 2,
        errorOutput: "npm ERR!",
        streamId: "stream-99",
      });

      expect(handler).toHaveBeenCalledOnce();
      expect(handler).toHaveBeenCalledWith(
        "build:failed",
        expect.objectContaining({ agentId: "engineer-2", exitCode: 2 }),
        1,
      );
    });

    it("should include build:failed in listener counts", () => {
      const bus = getEventBus();

      bus.on("build:failed", vi.fn());
      const counts = bus.listenerCounts();

      expect(counts["build:failed"]).toBe(1);
    });
  });

  describe("build:passed event", () => {
    it("should emit and receive build:passed events", () => {
      const bus = getEventBus();
      const handler = vi.fn();

      bus.on("build:passed", handler);
      bus.emit("build:passed", {
        agentId: "engineer-1",
        streamId: "stream-43",
      });

      expect(handler).toHaveBeenCalledOnce();
      expect(handler).toHaveBeenCalledWith(
        { agentId: "engineer-1", streamId: "stream-43" },
        1,
      );
    });

    it("should include build:passed in wildcard subscription", () => {
      const bus = getEventBus();
      const handler = vi.fn();

      bus.onAny(handler);
      bus.emit("build:passed", {
        agentId: "engineer-3",
        streamId: "stream-50",
      });

      expect(handler).toHaveBeenCalledOnce();
      expect(handler).toHaveBeenCalledWith(
        "build:passed",
        expect.objectContaining({ agentId: "engineer-3" }),
        1,
      );
    });

    it("should include build:passed in listener counts", () => {
      const bus = getEventBus();

      bus.on("build:passed", vi.fn());
      const counts = bus.listenerCounts();

      expect(counts["build:passed"]).toBe(1);
    });
  });

  describe("merge:completed event", () => {
    it("should emit and receive merge:completed events", () => {
      const bus = getEventBus();
      const handler = vi.fn();

      bus.on("merge:completed", handler);
      bus.emit("merge:completed", {
        branch: "feature/adj-052.3.1",
        taskId: "T-31",
      });

      expect(handler).toHaveBeenCalledOnce();
      expect(handler).toHaveBeenCalledWith(
        { branch: "feature/adj-052.3.1", taskId: "T-31" },
        1,
      );
    });

    it("should include merge:completed in wildcard subscription", () => {
      const bus = getEventBus();
      const handler = vi.fn();

      bus.onAny(handler);
      bus.emit("merge:completed", {
        branch: "fix/race-condition",
        taskId: "T-32",
      });

      expect(handler).toHaveBeenCalledOnce();
      expect(handler).toHaveBeenCalledWith(
        "merge:completed",
        expect.objectContaining({ branch: "fix/race-condition" }),
        1,
      );
    });

    it("should include merge:completed in listener counts", () => {
      const bus = getEventBus();

      bus.on("merge:completed", vi.fn());
      const counts = bus.listenerCounts();

      expect(counts["merge:completed"]).toBe(1);
    });
  });

  describe("merge:conflict event", () => {
    it("should emit and receive merge:conflict events", () => {
      const bus = getEventBus();
      const handler = vi.fn();

      bus.on("merge:conflict", handler);
      bus.emit("merge:conflict", {
        branch: "feature/adj-052.3.2",
        conflictFiles: ["src/services/event-bus.ts", "src/types/index.ts"],
      });

      expect(handler).toHaveBeenCalledOnce();
      expect(handler).toHaveBeenCalledWith(
        {
          branch: "feature/adj-052.3.2",
          conflictFiles: ["src/services/event-bus.ts", "src/types/index.ts"],
        },
        1,
      );
    });

    it("should include merge:conflict in wildcard subscription", () => {
      const bus = getEventBus();
      const handler = vi.fn();

      bus.onAny(handler);
      bus.emit("merge:conflict", {
        branch: "feature/broken",
        conflictFiles: ["package.json"],
      });

      expect(handler).toHaveBeenCalledOnce();
      expect(handler).toHaveBeenCalledWith(
        "merge:conflict",
        expect.objectContaining({ branch: "feature/broken" }),
        1,
      );
    });

    it("should include merge:conflict in listener counts", () => {
      const bus = getEventBus();

      bus.on("merge:conflict", vi.fn());
      const counts = bus.listenerCounts();

      expect(counts["merge:conflict"]).toBe(1);
    });
  });

  describe("all event types", () => {
    it("should handle task:updated event", () => {
      const bus = getEventBus();
      const handler = vi.fn();

      bus.on("task:updated", handler);
      bus.emit("task:updated", taskUpdatedEvent({ status: "in_progress" }));

      expect(handler).toHaveBeenCalledWith(
        expect.objectContaining({ id: "T-1", status: "in_progress", previousStatus: "todo" }),
        1,
      );
    });

    it("should handle task:completed event", () => {
      const bus = getEventBus();
      const handler = vi.fn();

      bus.on("task:completed", handler);
      bus.emit("task:completed", taskEvent({ status: "done" }));

      expect(handler).toHaveBeenCalledOnce();
    });

    it("should handle task:deleted event", () => {
      const bus = getEventBus();
      const handler = vi.fn();
      const { id, projectId, title, actor, at } = taskEvent();

      bus.on("task:deleted", handler);
      bus.emit("task:deleted", { id, projectId, title, actor, at, deletedIds: ["T-1", "T-2"] });

      expect(handler).toHaveBeenCalledWith(expect.objectContaining({ deletedIds: ["T-1", "T-2"] }), 1);
    });

    it("should handle agent:status_changed event", () => {
      const bus = getEventBus();
      const handler = vi.fn();

      bus.on("agent:status_changed", handler);
      bus.emit("agent:status_changed", {
        agent: "onyx",
        status: "working",
        activity: "implementing SSE",
      });

      expect(handler).toHaveBeenCalledWith(
        expect.objectContaining({ agent: "onyx", status: "working" }),
        1,
      );
    });

    it("should handle stream:status event", () => {
      const bus = getEventBus();
      const handler = vi.fn();

      bus.on("stream:status", handler);
      bus.emit("stream:status", {
        streamId: "stream-1",
        agent: "onyx",
        state: "started",
      });

      expect(handler).toHaveBeenCalledWith(
        expect.objectContaining({ streamId: "stream-1", state: "started" }),
        1,
      );
    });
  });
});
