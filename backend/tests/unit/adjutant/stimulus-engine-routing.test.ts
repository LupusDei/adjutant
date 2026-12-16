/**
 * Wake routing: a schedule that fires sends its agent a message with the reason.
 */

// Suppress logging
vi.mock("../../../src/utils/index.js", () => ({
  logInfo: vi.fn(),
  logWarn: vi.fn(),
  logError: vi.fn(),
  logDebug: vi.fn(),
}));

import { describe, it, expect, vi, beforeEach } from "vitest";

import type { WakeReason } from "../../../src/services/adjutant/stimulus-engine.js";

// ============================================================================
// adj-163.2.1: WakeReason field propagation from setupRecurringTimer
// ============================================================================

describe("WakeReason — targetAgent fields from recurring schedule", () => {
  it("should include targetAgent in WakeReason when schedule has targetAgent", () => {
    // This test verifies the WakeReason type accepts the new fields
    const reason: WakeReason = {
      type: "recurring",
      reason: "Health check",
      targetAgent: "nova",
      targetTmuxSession: "tmux-nova-123",
      scheduleId: "sched-1",
    };

    expect(reason.targetAgent).toBe("nova");
    expect(reason.targetTmuxSession).toBe("tmux-nova-123");
    expect(reason.scheduleId).toBe("sched-1");
  });

  it("should allow WakeReason without targetAgent fields (backwards compat)", () => {
    const reason: WakeReason = {
      type: "recurring",
      reason: "Health check",
    };

    expect(reason.targetAgent).toBeUndefined();
    expect(reason.targetTmuxSession).toBeUndefined();
    expect(reason.scheduleId).toBeUndefined();
  });

  it("should allow non-recurring WakeReason types without new fields", () => {
    const criticalReason: WakeReason = {
      type: "critical",
      reason: "Build failed",
      signal: {
        id: "sig-1",
        event: "build:failed",
        data: {},
        urgency: "critical",
        timestamp: new Date(),
        count: 1,
      },
    };

    expect(criticalReason.targetAgent).toBeUndefined();
    expect(criticalReason.scheduleId).toBeUndefined();
  });
});

// ============================================================================
// Delivering a schedule's wake as a message
// ============================================================================

import { deliverScheduledWake } from "../../../src/services/adjutant/wake-routing.js";

describe("deliverScheduledWake", () => {
  it("sends the schedule's agent a message with the reason", () => {
    const send = vi.fn();
    deliverScheduledWake(
      { type: "recurring", reason: "Check the build", targetAgent: "kerrigan", scheduleId: "sched-1" },
      { send },
    );

    expect(send).toHaveBeenCalledTimes(1);
    const [to, body] = send.mock.calls[0] as [string, string];
    expect(to).toBe("kerrigan");
    expect(body).toContain("Check the build");
    expect(body).toContain("sched-1");
  });

  it("sends nothing for a wake without an agent: nobody coordinates any more", () => {
    const send = vi.fn();
    deliverScheduledWake({ type: "recurring", reason: "orphan" }, { send });
    deliverScheduledWake({ type: "scheduled", reason: "a check", targetAgent: "kerrigan" }, { send });

    expect(send).not.toHaveBeenCalled();
  });
});
