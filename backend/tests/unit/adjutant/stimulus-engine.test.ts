// Suppress logging
vi.mock("../../../src/utils/index.js", () => ({
  logInfo: vi.fn(),
  logWarn: vi.fn(),
  logError: vi.fn(),
  logDebug: vi.fn(),
}));

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

import {
  StimulusEngine,
  buildSituationPrompt,
  buildBootstrapPrompt,
  type WakeCallback,
  type WakeReason,
} from "../../../src/services/adjutant/stimulus-engine.js";
import type { Signal } from "../../../src/services/adjutant/signal-aggregator.js";
import type { SignalSnapshot } from "../../../src/services/adjutant/signal-aggregator.js";

function makeSignal(overrides: Partial<Signal> = {}): Signal {
  return {
    id: "sig-1",
    event: "build:failed",
    data: { agentId: "w1", exitCode: 1, errorOutput: "err", streamId: "s1" },
    urgency: "critical",
    timestamp: new Date(),
    count: 1,
    ...overrides,
  };
}

describe("StimulusEngine", () => {
  let engine: StimulusEngine;
  let wakeSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.useFakeTimers();
    engine = new StimulusEngine();
    wakeSpy = vi.fn();
    engine.onWake(wakeSpy);
  });

  afterEach(() => {
    engine.destroy();
    vi.useRealTimers();
  });

  // ======================================================================
  // Critical signal wake
  // ======================================================================

  describe("handleCriticalSignal", () => {
    it("fires wake callback with critical signal reason", () => {
      const signal = makeSignal();
      engine.handleCriticalSignal(signal);
      expect(wakeSpy).toHaveBeenCalledOnce();
      const reason: WakeReason = wakeSpy.mock.calls[0]![0];
      expect(reason.type).toBe("critical");
      expect(reason.signal).toBe(signal);
    });

    it("respects 90-second cooldown between wakes", () => {
      engine.handleCriticalSignal(makeSignal({ id: "s1" }));
      expect(wakeSpy).toHaveBeenCalledTimes(1);

      // Second signal within cooldown — should not fire immediately
      engine.handleCriticalSignal(makeSignal({ id: "s2" }));
      expect(wakeSpy).toHaveBeenCalledTimes(1);

      // Advance past cooldown
      vi.advanceTimersByTime(91_000);
      expect(wakeSpy).toHaveBeenCalledTimes(2);
      const reason: WakeReason = wakeSpy.mock.calls[1]![0];
      expect(reason.type).toBe("critical");
    });

    it("queues multiple signals during cooldown and fires once on expiry", () => {
      engine.handleCriticalSignal(makeSignal({ id: "s1" }));
      expect(wakeSpy).toHaveBeenCalledTimes(1);

      // Two more during cooldown
      engine.handleCriticalSignal(makeSignal({ id: "s2" }));
      engine.handleCriticalSignal(makeSignal({ id: "s3" }));

      vi.advanceTimersByTime(91_000);
      // Should fire once with the queued signal (latest)
      expect(wakeSpy).toHaveBeenCalledTimes(2);
    });
  });

  // ======================================================================
  // Scheduled checks
  // ======================================================================

  describe("scheduleCheck", () => {
    it("fires wake callback after specified delay", () => {
      engine.scheduleCheck(60_000, "Check worker progress");
      expect(wakeSpy).not.toHaveBeenCalled();

      vi.advanceTimersByTime(60_000);
      expect(wakeSpy).toHaveBeenCalledOnce();
      const reason: WakeReason = wakeSpy.mock.calls[0]![0];
      expect(reason.type).toBe("scheduled");
      expect(reason.reason).toBe("Check worker progress");
    });

    it("returns a check ID", () => {
      const id = engine.scheduleCheck(60_000, "test");
      expect(typeof id).toBe("string");
      expect(id.length).toBeGreaterThan(0);
    });

    it("can be cancelled", () => {
      const id = engine.scheduleCheck(60_000, "test");
      engine.cancelCheck(id);
      vi.advanceTimersByTime(60_000);
      expect(wakeSpy).not.toHaveBeenCalled();
    });

    it("respects cooldown — delays if within cooldown window", () => {
      // Trigger initial wake to start cooldown
      engine.handleCriticalSignal(makeSignal());
      expect(wakeSpy).toHaveBeenCalledTimes(1);

      // Schedule a check that would fire during cooldown
      engine.scheduleCheck(10_000, "during cooldown");
      vi.advanceTimersByTime(10_000);
      // Should not fire yet — still in cooldown
      expect(wakeSpy).toHaveBeenCalledTimes(1);

      // Advance past cooldown
      vi.advanceTimersByTime(81_000);
      expect(wakeSpy).toHaveBeenCalledTimes(2);
    });
  });

  // ======================================================================
  // Event watches
  // ======================================================================

  describe("registerWatch", () => {
    it("returns a watch ID", () => {
      const id = engine.registerWatch("task:completed");
      expect(typeof id).toBe("string");
    });

    it("fires wake on matching event via triggerWatch", () => {
      engine.registerWatch("task:completed", undefined, undefined, "Wait for the task");
      engine.triggerWatch("task:completed", { id: "T-100" });

      expect(wakeSpy).toHaveBeenCalledOnce();
      const reason: WakeReason = wakeSpy.mock.calls[0]![0];
      expect(reason.type).toBe("watch");
      expect(reason.reason).toBe("Wait for the task");
    });

    it("does not fire on non-matching event", () => {
      engine.registerWatch("task:completed");
      engine.triggerWatch("build:passed", { agentId: "w1" });
      expect(wakeSpy).not.toHaveBeenCalled();
    });

    it("applies filter when provided", () => {
      engine.registerWatch("task:completed", { id: "T-100" });
      // Non-matching filter
      engine.triggerWatch("task:completed", { id: "T-200" });
      expect(wakeSpy).not.toHaveBeenCalled();

      // Matching filter
      engine.triggerWatch("task:completed", { id: "T-100" });
      expect(wakeSpy).toHaveBeenCalledOnce();
    });

    it("times out after specified duration", () => {
      engine.registerWatch("task:completed", undefined, 60_000, "Watch with timeout");
      vi.advanceTimersByTime(60_000);
      expect(wakeSpy).toHaveBeenCalledOnce();
      const reason: WakeReason = wakeSpy.mock.calls[0]![0];
      expect(reason.type).toBe("watch_timeout");
    });

    it("can be cancelled", () => {
      const id = engine.registerWatch("task:completed", undefined, 60_000, "test");
      engine.cancelWatch(id);
      vi.advanceTimersByTime(60_000);
      expect(wakeSpy).not.toHaveBeenCalled();
    });

    it("is removed after it fires", () => {
      engine.registerWatch("task:completed");
      engine.triggerWatch("task:completed", {});
      expect(wakeSpy).toHaveBeenCalledTimes(1);

      // Second trigger should not fire again
      engine.triggerWatch("task:completed", {});
      expect(wakeSpy).toHaveBeenCalledTimes(1);
    });
  });

  // ======================================================================
  // getPendingSchedule
  // ======================================================================

  describe("getPendingSchedule", () => {
    it("returns pending checks and watches", () => {
      engine.scheduleCheck(60_000, "Check A");
      engine.registerWatch("task:completed", undefined, 120_000, "Watch B");

      const pending = engine.getPendingSchedule();
      expect(pending.checks).toHaveLength(1);
      expect(pending.checks[0]!.reason).toBe("Check A");
      expect(pending.watches).toHaveLength(1);
      expect(pending.watches[0]!.reason).toBe("Watch B");
    });

    it("excludes cancelled items", () => {
      const checkId = engine.scheduleCheck(60_000, "Check A");
      const watchId = engine.registerWatch("task:completed", undefined, 120_000, "Watch B");
      engine.cancelCheck(checkId);
      engine.cancelWatch(watchId);

      const pending = engine.getPendingSchedule();
      expect(pending.checks).toHaveLength(0);
      expect(pending.watches).toHaveLength(0);
    });
  });

  // ======================================================================
  // Multiple wake callbacks
  // ======================================================================

  describe("onWake", () => {
    it("supports multiple callbacks", () => {
      const spy2 = vi.fn();
      engine.onWake(spy2);
      engine.handleCriticalSignal(makeSignal());
      expect(wakeSpy).toHaveBeenCalledOnce();
      expect(spy2).toHaveBeenCalledOnce();
    });

    it("does not break engine if callback throws", () => {
      const throwingSpy = vi.fn(() => { throw new Error("boom"); });
      const spy2 = vi.fn();
      engine = new StimulusEngine();
      engine.onWake(throwingSpy);
      engine.onWake(spy2);
      engine.handleCriticalSignal(makeSignal());
      expect(throwingSpy).toHaveBeenCalledOnce();
      expect(spy2).toHaveBeenCalledOnce();
    });
  });

  // ======================================================================
  // Edge cases (adj-054.7 — QA)
  // ======================================================================

  describe("edge cases", () => {
    it("triggerWatch with null data skips watches with filters", () => {
      engine.registerWatch("task:completed", { id: "T-100" });
      engine.triggerWatch("task:completed", null);
      expect(wakeSpy).not.toHaveBeenCalled();
    });

    it("triggerWatch with null data fires watches without filters", () => {
      engine.registerWatch("task:completed", undefined, undefined, "No filter watch");
      engine.triggerWatch("task:completed", null);
      expect(wakeSpy).toHaveBeenCalledOnce();
    });

    it("cancelCheck with non-existent ID does not crash", () => {
      expect(() => { engine.cancelCheck("nonexistent-id"); }).not.toThrow();
    });

    it("cancelWatch with non-existent ID does not crash", () => {
      expect(() => { engine.cancelWatch("nonexistent-id"); }).not.toThrow();
    });

    it("destroy clears cooldown queue and timer", () => {
      // Trigger a wake to start cooldown
      engine.handleCriticalSignal(makeSignal());
      expect(wakeSpy).toHaveBeenCalledTimes(1);

      // Queue signals during cooldown
      engine.handleCriticalSignal(makeSignal({ id: "s2" }));
      engine.handleCriticalSignal(makeSignal({ id: "s3" }));

      // Destroy should clear everything
      engine.destroy();

      // Advance past cooldown — queued signals should NOT fire
      vi.advanceTimersByTime(91_000);
      expect(wakeSpy).toHaveBeenCalledTimes(1);
    });

    it("destroy clears all scheduled checks", () => {
      engine.scheduleCheck(60_000, "Check A");
      engine.scheduleCheck(120_000, "Check B");
      engine.destroy();

      vi.advanceTimersByTime(120_000);
      expect(wakeSpy).not.toHaveBeenCalled();
    });

    it("destroy clears all watches with timeout timers", () => {
      engine.registerWatch("task:completed", undefined, 60_000, "Watch A");
      engine.destroy();

      vi.advanceTimersByTime(60_000);
      expect(wakeSpy).not.toHaveBeenCalled();
    });

    it("getPendingSchedule returns empty when nothing is pending", () => {
      const pending = engine.getPendingSchedule();
      expect(pending.checks).toHaveLength(0);
      expect(pending.watches).toHaveLength(0);
    });

    it("multiple watches for same event fire independently", () => {
      engine.registerWatch("task:completed", { id: "T-100" }, undefined, "Watch 1");
      engine.registerWatch("task:completed", { id: "T-100" }, undefined, "Watch 2");

      engine.triggerWatch("task:completed", { id: "T-100" });
      // Both should fire (though second may be queued by cooldown)
      // First fires immediately, second is queued
      expect(wakeSpy).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(91_000);
      expect(wakeSpy).toHaveBeenCalledTimes(2);
    });

    it("cooldown timer fires latest queued reason", () => {
      // First wake
      engine.handleCriticalSignal(makeSignal({ id: "s1", event: "build:failed" }));
      expect(wakeSpy).toHaveBeenCalledTimes(1);

      // Queue two during cooldown — latest should win
      engine.scheduleCheck(0, "Early check");
      vi.advanceTimersByTime(1); // Fire the 0ms setTimeout
      engine.scheduleCheck(0, "Late check");
      vi.advanceTimersByTime(1); // Fire the second 0ms setTimeout

      // Advance past cooldown
      vi.advanceTimersByTime(91_000);
      expect(wakeSpy).toHaveBeenCalledTimes(2);
      const lastReason: WakeReason = wakeSpy.mock.calls[1]![0];
      expect(lastReason.reason).toBe("Late check");
    });
  });
});

// ========================================================================
// Prompt builders (adj-054.2.2)
// ========================================================================

describe("buildSituationPrompt", () => {
  it("includes wake reason", () => {
    const prompt = buildSituationPrompt({
      wakeReason: "build:failed — agent w1",
      signals: [],
      contextSnapshot: {},
      stateSnapshot: {
        activeAgents: 3,
        workingAgents: 2,
        blockedAgents: 0,
        idleAgents: 1,
        tasksInProgress: 5,
        tasksTodo: 2,
      },
      pendingSchedule: { checks: [], watches: [] },
      recentDecisions: [],
    });
    expect(prompt).toContain("build:failed");
    expect(prompt).toContain("w1");
  });

  it("includes critical signals section", () => {
    const signal = makeSignal({ event: "build:failed" });
    const prompt = buildSituationPrompt({
      wakeReason: "Critical event",
      signals: [signal],
      contextSnapshot: {},
      stateSnapshot: {
        activeAgents: 1,
        workingAgents: 1,
        blockedAgents: 0,
        idleAgents: 0,
        tasksInProgress: 1,
        tasksTodo: 0,
      },
      pendingSchedule: { checks: [], watches: [] },
      recentDecisions: [],
    });
    expect(prompt).toContain("CRITICAL");
    expect(prompt).toContain("build:failed");
  });

  it("includes context signals section", () => {
    const contextSnapshot: SignalSnapshot = {
      "task:completed": [{
        id: "s1",
        event: "task:completed",
        data: { id: "T-100", title: "done" },
        urgency: "context",
        timestamp: new Date(),
        count: 1,
      }],
    };
    const prompt = buildSituationPrompt({
      wakeReason: "test",
      signals: [],
      contextSnapshot,
      stateSnapshot: {
        activeAgents: 1,
        workingAgents: 1,
        blockedAgents: 0,
        idleAgents: 0,
        tasksInProgress: 1,
        tasksTodo: 0,
      },
      pendingSchedule: { checks: [], watches: [] },
      recentDecisions: [],
    });
    expect(prompt).toContain("context");
    expect(prompt).toContain("task:completed");
  });

  it("includes state snapshot", () => {
    const prompt = buildSituationPrompt({
      wakeReason: "test",
      signals: [],
      contextSnapshot: {},
      stateSnapshot: {
        activeAgents: 5,
        workingAgents: 3,
        blockedAgents: 1,
        idleAgents: 1,
        tasksInProgress: 8,
        tasksTodo: 4,
      },
      pendingSchedule: { checks: [], watches: [] },
      recentDecisions: [],
    });
    expect(prompt).toContain("5");
    expect(prompt).toContain("3 working");
    expect(prompt).toContain("1 blocked");
    expect(prompt).toContain("Tasks: 8 in progress, 4 to do");
  });

  it("includes pending schedule", () => {
    const prompt = buildSituationPrompt({
      wakeReason: "test",
      signals: [],
      contextSnapshot: {},
      stateSnapshot: {
        activeAgents: 1,
        workingAgents: 1,
        blockedAgents: 0,
        idleAgents: 0,
        tasksInProgress: 1,
        tasksTodo: 0,
      },
      pendingSchedule: {
        checks: [{ id: "c1", reason: "Check worker-5", firesAt: Date.now() + 720_000, scheduledAt: Date.now() - 180_000 }],
        watches: [{ id: "w1", event: "task:completed", reason: "Watch T-42", registeredAt: Date.now() }],
      },
      recentDecisions: [],
    });
    expect(prompt).toContain("Check worker-5");
    expect(prompt).toContain("Watch T-42");
  });

  it("includes recent decisions", () => {
    const prompt = buildSituationPrompt({
      wakeReason: "test",
      signals: [],
      contextSnapshot: {},
      stateSnapshot: {
        activeAgents: 1,
        workingAgents: 1,
        blockedAgents: 0,
        idleAgents: 0,
        tasksInProgress: 1,
        tasksTodo: 0,
      },
      pendingSchedule: { checks: [], watches: [] },
      recentDecisions: [
        { behavior: "stimulus-engine", action: "spawn_worker", target: "worker-5", reason: "adj-042.1 unblocked", createdAt: new Date(Date.now() - 1080_000).toISOString() },
      ],
    });
    expect(prompt).toContain("spawn_worker");
    expect(prompt).toContain("worker-5");
  });

  it("includes closing instruction", () => {
    const prompt = buildSituationPrompt({
      wakeReason: "test",
      signals: [],
      contextSnapshot: {},
      stateSnapshot: {
        activeAgents: 1,
        workingAgents: 1,
        blockedAgents: 0,
        idleAgents: 0,
        tasksInProgress: 1,
        tasksTodo: 0,
      },
      pendingSchedule: { checks: [], watches: [] },
      recentDecisions: [],
    });
    expect(prompt).toContain("Assess and act");
  });

  it("produces a single-line prompt (no newlines) for tmux injection", () => {
    const prompt = buildSituationPrompt({
      wakeReason: "test",
      signals: [makeSignal()],
      contextSnapshot: { "task:completed": [{ id: "s1", event: "task:completed", data: {}, urgency: "context", timestamp: new Date(), count: 1 }] },
      stateSnapshot: {
        activeAgents: 1,
        workingAgents: 1,
        blockedAgents: 0,
        idleAgents: 0,
        tasksInProgress: 1,
        tasksTodo: 0,
      },
      pendingSchedule: { checks: [], watches: [] },
      recentDecisions: [],
    });
    expect(prompt).not.toContain("\n");
  });
});

describe("buildBootstrapPrompt", () => {
  it("contains BOOTSTRAP header", () => {
    const prompt = buildBootstrapPrompt();
    expect(prompt).toContain("BOOTSTRAP");
  });

  it("instructs to call list_agents and list_tasks", () => {
    const prompt = buildBootstrapPrompt();
    expect(prompt).toContain("list_agents");
    expect(prompt).toContain("list_tasks");
  });

  it("mentions schedule_check for follow-ups", () => {
    const prompt = buildBootstrapPrompt();
    expect(prompt).toContain("schedule_check");
  });

  it("produces a single-line prompt (no newlines)", () => {
    const prompt = buildBootstrapPrompt();
    expect(prompt).not.toContain("\n");
  });
});
