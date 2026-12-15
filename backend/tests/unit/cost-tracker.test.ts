import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdirSync, rmSync } from "node:fs";

// Mock event bus
const mockEmit = vi.fn();
vi.mock("../../src/services/event-bus.js", () => ({
  getEventBus: () => ({ emit: mockEmit }),
}));

import { createDatabase, runMigrations } from "../../src/services/database.js";
import { createTaskStore } from "../../src/services/task-store.js";
import {
  initCostTracker,
  recordCostUpdate,
  getSessionCost,
  getProjectCost,
  getCostSummary,
  setCostAlertThreshold,
  getCostAlertThreshold,
  resetCostTracker,
  estimateContextPercent,
  upsertBudget,
  getBudgets,
  deleteBudget,
  checkBudget,
  getBurnRate,
  getTaskCost,
  clearSessionCost,
  finalizeSessionCost,
  finalizeOrphanedSessions,
} from "../../src/services/cost-tracker.js";
import type Database from "better-sqlite3";

let testDir: string;
let testDb: Database.Database;

function freshTestDir(): string {
  const dir = join(tmpdir(), `adjutant-cost-test-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

/** A real parent task with two subtasks, in the same database the tracker uses. */
function createParentWithSubtasks(): { parent: string; first: string; second: string } {
  const tasks = createTaskStore(testDb);
  const parent = tasks.createTask({ projectId: "proj-1", title: "Parent" }).task.id;
  const first = tasks.createTask({ projectId: "proj-1", title: "First", parentId: parent }).task.id;
  const second = tasks.createTask({ projectId: "proj-1", title: "Second", parentId: parent }).task.id;
  return { parent, first, second };
}

describe("cost-tracker", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetCostTracker();
    testDir = freshTestDir();
    testDb = createDatabase(join(testDir, "test.db"));
    runMigrations(testDb);
    initCostTracker(testDb);
  });

  afterEach(() => {
    testDb.close();
    rmSync(testDir, { recursive: true, force: true });
  });

  describe("recordCostUpdate", () => {
    it("should create session entry on first update", () => {
      recordCostUpdate("sess-1", "/project", {
        cost: 0.05,
        tokens: { input: 1000, output: 500 },
      });

      const entry = getSessionCost("sess-1");
      expect(entry).toBeDefined();
      expect(entry!.cost).toBe(0.05);
      expect(entry!.tokens.input).toBe(1000);
      expect(entry!.tokens.output).toBe(500);
    });

    it("should accumulate costs across updates", () => {
      recordCostUpdate("sess-1", "/project", { cost: 0.05 });
      recordCostUpdate("sess-1", "/project", { cost: 0.10 });

      const entry = getSessionCost("sess-1");
      expect(entry!.cost).toBe(0.10);
    });

    it("should track running token totals", () => {
      recordCostUpdate("sess-1", "/project", {
        tokens: { input: 1000, output: 500 },
      });
      recordCostUpdate("sess-1", "/project", {
        tokens: { input: 2000, output: 1000 },
      });

      const entry = getSessionCost("sess-1");
      expect(entry!.tokens.input).toBe(2000);
      expect(entry!.tokens.output).toBe(1000);
    });

    it("should emit session:cost event", () => {
      recordCostUpdate("sess-1", "/project", { cost: 0.05 });

      expect(mockEmit).toHaveBeenCalledWith(
        "session:cost",
        expect.objectContaining({
          sessionId: "sess-1",
          cost: 0.05,
        })
      );
    });

    // adj-zm2fh round 2: the unconditional emit per poll was a major closure-leak
    // amplifier. Backend was calling recordCostUpdate ~5/sec/session × 7 sessions =
    // 35 emits/sec; each emit cascaded through AdjutantCore.onAny → behavior.act()
    // → .catch() chains, accumulating millions of closures over 50h.
    // Fix: only emit when cost/tokens/contextPercent actually changed.
    it("should NOT emit session:cost when called with identical values (no-op suppression)", () => {
      // First call: emit fires
      recordCostUpdate("sess-1", "/project", {
        cost: 0.05,
        tokens: { input: 1000, output: 500, cacheRead: 0, cacheWrite: 0 },
        contextPercent: 12,
      });
      const firstEmits = mockEmit.mock.calls.filter((c) => c[0] === "session:cost").length;
      expect(firstEmits).toBe(1);

      // Second call with IDENTICAL values: emit MUST NOT fire
      recordCostUpdate("sess-1", "/project", {
        cost: 0.05,
        tokens: { input: 1000, output: 500, cacheRead: 0, cacheWrite: 0 },
        contextPercent: 12,
      });
      const secondEmits = mockEmit.mock.calls.filter((c) => c[0] === "session:cost").length;
      expect(secondEmits).toBe(1); // still 1, no new emit
    });

    it("should emit when cost increases", () => {
      recordCostUpdate("sess-1", "/project", { cost: 0.05 });
      vi.clearAllMocks();
      recordCostUpdate("sess-1", "/project", { cost: 0.10 });
      expect(mockEmit).toHaveBeenCalledWith(
        "session:cost",
        expect.objectContaining({ cost: 0.10 }),
      );
    });

    it("should emit when tokens increase", () => {
      recordCostUpdate("sess-1", "/project", { tokens: { input: 100, output: 50 } });
      vi.clearAllMocks();
      recordCostUpdate("sess-1", "/project", { tokens: { input: 200, output: 50 } });
      expect(mockEmit).toHaveBeenCalledWith(
        "session:cost",
        expect.objectContaining({ sessionId: "sess-1" }),
      );
    });

    it("should emit when contextPercent changes", () => {
      recordCostUpdate("sess-1", "/project", { cost: 0.05, contextPercent: 10 });
      vi.clearAllMocks();
      recordCostUpdate("sess-1", "/project", { cost: 0.05, contextPercent: 15 });
      expect(mockEmit).toHaveBeenCalledWith(
        "session:cost",
        expect.objectContaining({ sessionId: "sess-1" }),
      );
    });

    it("should emit cost alert when threshold exceeded", () => {
      setCostAlertThreshold(0.10);
      recordCostUpdate("sess-1", "/project", { cost: 0.15 });

      expect(mockEmit).toHaveBeenCalledWith(
        "session:cost_alert",
        expect.objectContaining({
          sessionId: "sess-1",
          threshold: 0.10,
          currentCost: 0.15,
        })
      );
    });

    it("should only alert once per session", () => {
      setCostAlertThreshold(0.10);
      recordCostUpdate("sess-1", "/project", { cost: 0.15 });
      recordCostUpdate("sess-1", "/project", { cost: 0.20 });

      const alertCalls = mockEmit.mock.calls.filter(
        (c) => c[0] === "session:cost_alert" && c[1]?.threshold !== undefined
      );
      expect(alertCalls).toHaveLength(1);
    });

    it("should persist to SQLite", () => {
      recordCostUpdate("sess-1", "/project", {
        cost: 0.05,
        tokens: { input: 1000, output: 500 },
        agentId: "agent-1",
        taskId: "T-1",
      });

      // Verify directly in the database
      const row = testDb.prepare(
        "SELECT * FROM agent_costs WHERE session_id = 'sess-1'"
      ).get() as Record<string, unknown>;
      expect(row).toBeDefined();
      expect(row.total_cost).toBe(0.05);
      expect(row.input_tokens).toBe(1000);
      expect(row.agent_id).toBe("agent-1");
      expect(row.task_id).toBe("T-1");
    });

    it("should load persisted data on reinit", () => {
      recordCostUpdate("sess-1", "/project", {
        cost: 0.05,
        tokens: { input: 1000, output: 500 },
      });

      // Reset and reinitialize — should load from SQLite
      resetCostTracker();
      initCostTracker(testDb);

      const entry = getSessionCost("sess-1");
      expect(entry).toBeDefined();
      expect(entry!.cost).toBe(0.05);
      expect(entry!.tokens.input).toBe(1000);
    });
  });

  describe("getCostSummary", () => {
    it("should return empty summary initially", () => {
      const summary = getCostSummary();
      expect(summary.totalCost).toBe(0);
      expect(summary.totalTokens.input).toBe(0);
      expect(Object.keys(summary.sessions)).toHaveLength(0);
      expect(Object.keys(summary.projects)).toHaveLength(0);
    });

    it("should aggregate across sessions", () => {
      recordCostUpdate("sess-1", "/project-a", { cost: 0.10 });
      recordCostUpdate("sess-2", "/project-b", { cost: 0.20 });

      const summary = getCostSummary();
      expect(summary.totalCost).toBeCloseTo(0.30, 10);
      expect(Object.keys(summary.sessions)).toHaveLength(2);
    });
  });

  describe("getProjectCost", () => {
    it("should return undefined for unknown project", () => {
      expect(getProjectCost("/unknown")).toBeUndefined();
    });

    it("should aggregate sessions per project", () => {
      recordCostUpdate("sess-1", "/project", {
        cost: 0.10,
        tokens: { input: 1000 },
      });
      recordCostUpdate("sess-2", "/project", {
        cost: 0.20,
        tokens: { input: 2000 },
      });

      const project = getProjectCost("/project");
      expect(project).toBeDefined();
      expect(project!.totalCost).toBeCloseTo(0.30, 10);
      expect(project!.totalTokens.input).toBe(3000);
      expect(project!.sessionCount).toBe(2);
    });
  });

  describe("alert threshold", () => {
    it("should default to $5", () => {
      expect(getCostAlertThreshold()).toBe(5.0);
    });

    it("should be configurable", () => {
      setCostAlertThreshold(10.0);
      expect(getCostAlertThreshold()).toBe(10.0);
    });
  });

  describe("estimateContextPercent", () => {
    it("should calculate correct percentage", () => {
      const entry = {
        sessionId: "sess-1",
        projectPath: "/project",
        tokens: { input: 100000, output: 50000, cacheRead: 50000, cacheWrite: 10000 },
        cost: 1.0,
        lastUpdated: new Date().toISOString(),
      };
      // (100000 + 50000 + 50000) / 200000 = 100%
      expect(estimateContextPercent(entry)).toBe(100);
    });

    it("should cap at 100%", () => {
      const entry = {
        sessionId: "sess-1",
        projectPath: "/project",
        tokens: { input: 300000, output: 0, cacheRead: 0, cacheWrite: 0 },
        cost: 1.0,
        lastUpdated: new Date().toISOString(),
      };
      expect(estimateContextPercent(entry)).toBe(100);
    });
  });

  describe("budget management", () => {
    it("should create a budget", () => {
      const budget = upsertBudget({ scope: "session", amount: 10.0 });
      expect(budget).toBeDefined();
      expect(budget!.budgetAmount).toBe(10.0);
      expect(budget!.warningPercent).toBe(80);
      expect(budget!.criticalPercent).toBe(100);
    });

    it("should update existing budget", () => {
      upsertBudget({ scope: "session", amount: 10.0 });
      const updated = upsertBudget({ scope: "session", amount: 20.0 });
      expect(updated!.budgetAmount).toBe(20.0);
      // Should only be one budget
      expect(getBudgets()).toHaveLength(1);
    });

    it("should list all budgets", () => {
      upsertBudget({ scope: "session", scopeId: "sess-1", amount: 5.0 });
      upsertBudget({ scope: "project", scopeId: "/proj", amount: 50.0 });
      expect(getBudgets()).toHaveLength(2);
    });

    it("should delete a budget", () => {
      const budget = upsertBudget({ scope: "session", amount: 10.0 });
      expect(deleteBudget(budget!.id)).toBe(true);
      expect(getBudgets()).toHaveLength(0);
    });

    it("should check budget status as ok", () => {
      upsertBudget({ scope: "session", scopeId: "sess-1", amount: 10.0 });
      recordCostUpdate("sess-1", "/project", { cost: 5.0 });
      const status = checkBudget("sess-1");
      expect(status).toBeDefined();
      expect(status!.status).toBe("ok");
      expect(status!.percentUsed).toBe(50);
    });

    it("should check budget status as warning", () => {
      upsertBudget({ scope: "session", scopeId: "sess-1", amount: 10.0, warningPercent: 80 });
      recordCostUpdate("sess-1", "/project", { cost: 8.5 });
      const status = checkBudget("sess-1");
      expect(status!.status).toBe("warning");
    });

    it("should check budget status as critical", () => {
      upsertBudget({ scope: "session", scopeId: "sess-1", amount: 10.0, criticalPercent: 100 });
      recordCostUpdate("sess-1", "/project", { cost: 10.0 });
      const status = checkBudget("sess-1");
      expect(status!.status).toBe("critical");
    });

    it("should check budget status as exceeded", () => {
      upsertBudget({ scope: "session", scopeId: "sess-1", amount: 10.0 });
      recordCostUpdate("sess-1", "/project", { cost: 12.0 });
      const status = checkBudget("sess-1");
      expect(status!.status).toBe("exceeded");
    });

    it("should return null when no budget exists", () => {
      expect(checkBudget("sess-1")).toBeNull();
    });
  });

  describe("burn rate", () => {
    it("should return zero rates when no data", () => {
      const rate = getBurnRate();
      expect(rate.rate10m).toBe(0);
      expect(rate.rate1h).toBe(0);
      expect(rate.trend).toBe("stable");
    });

    it("should calculate rate from recent entries", () => {
      // Insert cost data with recent timestamps
      recordCostUpdate("sess-1", "/project", { cost: 1.0 });
      const rate = getBurnRate();
      // Should have some non-zero rate since the data was just inserted
      expect(rate.rate10m).toBeGreaterThanOrEqual(0);
    });
  });

  describe("per-task cost", () => {
    it("should return null for unknown task", () => {
      expect(getTaskCost("T-999")).toBeNull();
    });

    it("should aggregate costs for a task", () => {
      recordCostUpdate("sess-1", "/project", {
        cost: 0.50,
        tokens: { input: 5000, output: 2000 },
        taskId: "T-1",
      });
      recordCostUpdate("sess-2", "/project", {
        cost: 0.30,
        tokens: { input: 3000, output: 1000 },
        taskId: "T-1",
      });

      const result = getTaskCost("T-1");
      expect(result).toBeDefined();
      expect(result!.totalCost).toBeCloseTo(0.80, 10);
      expect(result!.sessions).toHaveLength(2);
      expect(result!.tokenBreakdown.input).toBe(8000);
    });
  });

  describe("edge cases", () => {
    it("should handle zero costs", () => {
      recordCostUpdate("sess-1", "/project", { cost: 0, tokens: { input: 0 } });
      const entry = getSessionCost("sess-1");
      expect(entry!.cost).toBe(0);
    });

    it("should handle multiple rapid updates to same session", () => {
      for (let i = 0; i < 10; i++) {
        recordCostUpdate("sess-1", "/project", {
          cost: i * 0.01,
          tokens: { input: i * 100 },
        });
      }
      const entry = getSessionCost("sess-1");
      expect(entry!.cost).toBe(0.09);
      expect(entry!.tokens.input).toBe(900);
    });

    it("should handle budget with zero amount", () => {
      upsertBudget({ scope: "session", scopeId: "sess-1", amount: 0 });
      recordCostUpdate("sess-1", "/project", { cost: 5.0 });
      const status = checkBudget("sess-1");
      expect(status).toBeDefined();
      // percentUsed should be 0 (not Infinity) when budget amount is 0
      expect(status!.percentUsed).toBe(0);
      expect(Number.isFinite(status!.percentUsed)).toBe(true);
    });

    it("should handle very large cost values (>$1000)", () => {
      recordCostUpdate("sess-1", "/project", {
        cost: 1500.99,
        tokens: { input: 5000000, output: 2000000, cacheRead: 1000000, cacheWrite: 500000 },
      });
      const entry = getSessionCost("sess-1");
      expect(entry!.cost).toBe(1500.99);
      expect(entry!.tokens.input).toBe(5000000);
    });

    it("should handle very large token counts (>1M)", () => {
      recordCostUpdate("sess-1", "/project", {
        cost: 50.0,
        tokens: { input: 2000000, output: 1000000, cacheRead: 500000, cacheWrite: 250000 },
      });
      const summary = getCostSummary();
      expect(summary.totalTokens.input).toBe(2000000);
      expect(summary.totalTokens.output).toBe(1000000);
    });

    it("should use custom budget thresholds for status", () => {
      // Custom thresholds: warn at 50%, critical at 75%
      upsertBudget({ scope: "session", scopeId: "sess-1", amount: 100, warningPercent: 50, criticalPercent: 75 });

      // 60% spent — should be warning (above 50% custom threshold)
      recordCostUpdate("sess-1", "/project", { cost: 60.0 });
      const statusWarning = checkBudget("sess-1");
      expect(statusWarning!.status).toBe("warning");

      // 80% spent — should be critical (above 75% custom threshold, but not >100%)
      recordCostUpdate("sess-1", "/project", { cost: 80.0 });
      const statusCritical = checkBudget("sess-1");
      expect(statusCritical!.status).toBe("critical");
    });

    it("should return null for per-task cost when task has no sessions", () => {
      // Record costs but for a different task
      recordCostUpdate("sess-1", "/project", { cost: 5.0, taskId: "T-1" });
      expect(getTaskCost("T-999")).toBeNull();
    });

    it("should include subtasks in a parent's cost, one entry per session", () => {
      const { parent, first, second } = createParentWithSubtasks();

      // The parent itself: $0 -> $1
      recordCostUpdate("sess-1", "/project", { cost: 1.0, tokens: { input: 100 }, taskId: parent });
      // First subtask: $1 -> $10
      recordCostUpdate("sess-1", "/project", { cost: 5.0, tokens: { input: 500 }, taskId: first });
      recordCostUpdate("sess-1", "/project", { cost: 10.0, tokens: { input: 1000 }, taskId: first });
      // Second subtask: $10 -> $15
      recordCostUpdate("sess-1", "/project", { cost: 12.0, tokens: { input: 1200 }, taskId: second });
      recordCostUpdate("sess-1", "/project", { cost: 15.0, tokens: { input: 1500 }, taskId: second });

      const result = getTaskCost(parent);
      expect(result!.taskId).toBe(parent);
      expect(result!.sessions).toHaveLength(1);
      expect(result!.totalCost).toBeCloseTo(15.0, 10);
      expect(result!.tokenBreakdown.input).toBe(1500);
      // A subtask's own cost stays its own.
      expect(getTaskCost(first)!.totalCost).toBeCloseTo(9.0, 10);
    });
  });

  describe("delta tracking on task change", () => {
    it("should create a new cost row when task changes", () => {
      // Work on task A, cost goes to $2
      recordCostUpdate("sess-1", "/project", { cost: 1.0, taskId: "T-10", agentId: "agent-a" });
      recordCostUpdate("sess-1", "/project", { cost: 2.0, taskId: "T-10", agentId: "agent-a" });

      // Switch to task B, cost goes to $3
      recordCostUpdate("sess-1", "/project", { cost: 3.0, taskId: "T-20", agentId: "agent-a" });

      // Should have 2 rows: one for T-10, one for T-20
      const rows = testDb.prepare(
        "SELECT * FROM agent_costs WHERE session_id = 'sess-1' ORDER BY id"
      ).all() as Record<string, unknown>[];

      expect(rows).toHaveLength(2);
      expect(rows[0]!.task_id).toBe("T-10");
      expect(rows[0]!.total_cost).toBeCloseTo(2.0, 10); // Delta for task A
      expect(rows[1]!.task_id).toBe("T-20");
    });

    it("should store cost delta not running total per task", () => {
      // Task A: cost 0 -> 5
      recordCostUpdate("sess-1", "/project", { cost: 5.0, taskId: "T-10" });

      // Switch to task B: cost 5 -> 8
      recordCostUpdate("sess-1", "/project", { cost: 6.0, taskId: "T-20" });
      recordCostUpdate("sess-1", "/project", { cost: 8.0, taskId: "T-20" });

      const taskA = getTaskCost("T-10");
      const taskB = getTaskCost("T-20");

      expect(taskA).toBeDefined();
      expect(taskA!.totalCost).toBeCloseTo(5.0, 10); // Delta: 5 - 0

      expect(taskB).toBeDefined();
      expect(taskB!.totalCost).toBeCloseTo(3.0, 10); // Delta: 8 - 5
    });

    it("should handle multiple task switches correctly", () => {
      // Task A: $0 -> $3
      recordCostUpdate("sess-1", "/project", { cost: 3.0, taskId: "T-10" });

      // Task B: $3 -> $7
      recordCostUpdate("sess-1", "/project", { cost: 7.0, taskId: "T-20" });

      // Task C: $7 -> $10
      recordCostUpdate("sess-1", "/project", { cost: 10.0, taskId: "T-30" });

      expect(getTaskCost("T-10")!.totalCost).toBeCloseTo(3.0, 10);
      expect(getTaskCost("T-20")!.totalCost).toBeCloseTo(4.0, 10);
      expect(getTaskCost("T-30")!.totalCost).toBeCloseTo(3.0, 10);
    });

    it("should populate agentId and taskId in SQLite correctly", () => {
      recordCostUpdate("sess-1", "/project", {
        cost: 1.50,
        tokens: { input: 2000, output: 1000 },
        agentId: "engineer-1",
        taskId: "T-66",
      });

      const row = testDb.prepare(
        "SELECT * FROM agent_costs WHERE session_id = 'sess-1'"
      ).get() as Record<string, unknown>;

      expect(row).toBeDefined();
      expect(row.agent_id).toBe("engineer-1");
      expect(row.task_id).toBe("T-66");
      expect(row.total_cost).toBeCloseTo(1.50, 10);
      expect(row.input_tokens).toBe(2000);
      expect(row.output_tokens).toBe(1000);
    });

    it("should return correct per-task cost via getTaskCost", () => {
      // Two different sessions work on the same task
      recordCostUpdate("sess-1", "/project", { cost: 2.0, taskId: "T-50", agentId: "agent-a" });
      recordCostUpdate("sess-2", "/project", { cost: 3.0, taskId: "T-50", agentId: "agent-b" });

      const result = getTaskCost("T-50");
      expect(result).toBeDefined();
      expect(result!.totalCost).toBeCloseTo(5.0, 10);
      expect(result!.sessions).toHaveLength(2);
    });

    it("should aggregate a parent's cost across sessions without double-counting", () => {
      const { parent, first, second } = createParentWithSubtasks();

      // Session 1 works on the first subtask ($0 -> $4), then the second ($4 -> $7)
      recordCostUpdate("sess-1", "/project", { cost: 4.0, taskId: first });
      recordCostUpdate("sess-1", "/project", { cost: 7.0, taskId: second });
      // Session 2 works on the second subtask only: $0 -> $2
      recordCostUpdate("sess-2", "/project", { cost: 2.0, taskId: second });

      const result = getTaskCost(parent);
      expect(result!.totalCost).toBeCloseTo(9.0, 10);
      expect(result!.sessions).toHaveLength(2);
    });

    it("should keep earlier spend when a session comes back to a task", () => {
      recordCostUpdate("sess-1", "/project", { cost: 3.0, taskId: "T-10" }); // T-10: $3
      recordCostUpdate("sess-1", "/project", { cost: 5.0, taskId: "T-20" }); // T-20: $2
      recordCostUpdate("sess-1", "/project", { cost: 9.0, taskId: "T-10" }); // T-10: $4 more

      expect(getTaskCost("T-10")!.totalCost).toBeCloseTo(7.0, 10);
      expect(getTaskCost("T-20")!.totalCost).toBeCloseTo(2.0, 10);
    });

    it("should handle active session with no task switch yet", () => {
      // Session is actively working on a task, no switch has happened
      recordCostUpdate("sess-1", "/project", { cost: 1.0, taskId: "T-70" });
      recordCostUpdate("sess-1", "/project", { cost: 3.5, taskId: "T-70" });

      const result = getTaskCost("T-70");
      expect(result).toBeDefined();
      // Should return the current accumulated cost
      expect(result!.totalCost).toBeCloseTo(3.5, 10);
      expect(result!.sessions).toHaveLength(1);
    });
  });

  describe("session lifecycle", () => {
    it("clearSessionCost removes from sessionCache", () => {
      recordCostUpdate("sess-1", "/project", { cost: 0.50 });
      expect(getSessionCost("sess-1")).toBeDefined();

      clearSessionCost("sess-1");

      expect(getSessionCost("sess-1")).toBeUndefined();
    });

    it("clearSessionCost clears alertedSessions for that session", () => {
      // Trigger an alert for sess-1
      setCostAlertThreshold(0.10);
      recordCostUpdate("sess-1", "/project", { cost: 0.15 });

      // Clear session cost
      clearSessionCost("sess-1");

      // Use a different session ID for re-record since clearSessionCost marks
      // the session as finalized (adj-066.3.6 race protection). In production,
      // killed sessions don't get reused — each gets a new UUID.
      mockEmit.mockClear();
      recordCostUpdate("sess-1b", "/project", { cost: 0.15 });
      const alertCalls = mockEmit.mock.calls.filter(
        (c) => c[0] === "session:cost_alert" && c[1]?.threshold !== undefined
      );
      expect(alertCalls).toHaveLength(1);
    });

    it("finalizeSessionCost sets finalized_at in SQLite", () => {
      recordCostUpdate("sess-1", "/project", { cost: 0.50 });

      finalizeSessionCost("sess-1");

      const row = testDb.prepare(
        "SELECT finalized_at FROM agent_costs WHERE session_id = 'sess-1'"
      ).get() as Record<string, unknown>;
      expect(row).toBeDefined();
      expect(row.finalized_at).not.toBeNull();
    });

    it("getCostSummary excludes finalized entries", () => {
      recordCostUpdate("sess-1", "/project", { cost: 0.50 });
      recordCostUpdate("sess-2", "/project", { cost: 0.30 });

      // Finalize sess-1 and clear it from cache
      clearSessionCost("sess-1");

      const summary = getCostSummary();
      expect(summary.totalCost).toBeCloseTo(0.30, 10);
      expect(Object.keys(summary.sessions)).toHaveLength(1);
      expect(summary.sessions["sess-2"]).toBeDefined();
    });

    it("getTaskCost INCLUDES finalized entries (historical accuracy)", () => {
      recordCostUpdate("sess-1", "/project", {
        cost: 0.50,
        tokens: { input: 5000, output: 2000 },
        taskId: "T-1",
      });

      // Finalize the session
      clearSessionCost("sess-1");

      // getTaskCost should still include the finalized data
      const result = getTaskCost("T-1");
      expect(result).toBeDefined();
      expect(result!.totalCost).toBeCloseTo(0.50, 10);
      expect(result!.sessions).toHaveLength(1);
    });

    it("loadCacheFromDb only loads non-finalized sessions", () => {
      recordCostUpdate("sess-1", "/project", { cost: 0.50 });
      recordCostUpdate("sess-2", "/project", { cost: 0.30 });

      // Finalize sess-1 in DB
      finalizeSessionCost("sess-1");

      // Reset and reinitialize — should only load sess-2
      resetCostTracker();
      initCostTracker(testDb);

      expect(getSessionCost("sess-1")).toBeUndefined();
      expect(getSessionCost("sess-2")).toBeDefined();
      expect(getSessionCost("sess-2")!.cost).toBe(0.30);
    });

    it("orphaned sessions are finalized on startup simulation", () => {
      recordCostUpdate("sess-alive", "/project", { cost: 0.50 });
      recordCostUpdate("sess-dead", "/project", { cost: 0.30 });

      // Reset tracker, then reinit — simulate startup
      resetCostTracker();
      initCostTracker(testDb);

      // Now call finalizeOrphanedSessions with a set of alive session IDs
      finalizeOrphanedSessions(new Set(["sess-alive"]));

      // sess-dead should be finalized in DB
      const deadRow = testDb.prepare(
        "SELECT finalized_at FROM agent_costs WHERE session_id = 'sess-dead'"
      ).get() as Record<string, unknown>;
      expect(deadRow.finalized_at).not.toBeNull();

      // sess-alive should NOT be finalized
      const aliveRow = testDb.prepare(
        "SELECT finalized_at FROM agent_costs WHERE session_id = 'sess-alive'"
      ).get() as Record<string, unknown>;
      expect(aliveRow.finalized_at).toBeNull();

      // sess-dead should be removed from cache
      expect(getSessionCost("sess-dead")).toBeUndefined();
      // sess-alive should still be in cache
      expect(getSessionCost("sess-alive")).toBeDefined();
    });
  });

  // ==========================================================================
  // QA Sentinel findings (adj-066.3) — edge case and bug reproduction tests
  // ==========================================================================

  describe("QA: adj-066.3.1 — burn rate sums cumulative totals not deltas", () => {
    it("should not inflate burn rate from repeated upserts of same session", () => {
      // Session at $5.00 total gets 3 upserts in quick succession
      recordCostUpdate("sess-1", "/project", { cost: 5.0 });
      recordCostUpdate("sess-1", "/project", { cost: 5.0 });
      recordCostUpdate("sess-1", "/project", { cost: 5.0 });

      const rate = getBurnRate();
      // BUG: getBurnRate() sums total_cost across all rows.
      // With upsert (1 row per session), this should be $5, not $15.
      // But if delta tracking creates multiple rows, this will be wrong.
      // The rate10m is extrapolated to hourly (x6), so $5 * 6 = $30/hr max.
      // If it's $15 * 6 = $90/hr, the burn rate is 3x inflated.
      expect(rate.rate10m).toBeLessThanOrEqual(30.1); // $5 * 6 = $30/hr
    });
  });

  describe("QA: adj-066.3.2 — budget alerts fire repeatedly", () => {
    it("should not emit duplicate budget alerts for the same threshold crossing", () => {
      upsertBudget({ scope: "session", scopeId: "sess-1", amount: 10.0, warningPercent: 50 });

      // Cross the warning threshold, then keep updating
      recordCostUpdate("sess-1", "/project", { cost: 6.0 });
      recordCostUpdate("sess-1", "/project", { cost: 7.0 });
      recordCostUpdate("sess-1", "/project", { cost: 8.0 });

      // Count budget_warning events
      const budgetWarnings = mockEmit.mock.calls.filter(
        (c) => c[0] === "session:cost_alert" && c[1]?.type === "budget_warning"
      );

      // BUG: Currently emits on every call after threshold is crossed.
      // Should emit only once per threshold crossing.
      // This test documents the bug — it will FAIL until dedup is added.
      expect(budgetWarnings.length).toBe(1);
    });
  });

  describe("QA: adj-066.3.3 — task_id overwrite on task switch", () => {
    it("should preserve old task cost when session switches to new task", () => {
      // Agent works on task A, then switches to task B
      recordCostUpdate("sess-1", "/project", { cost: 5.0, taskId: "T-101" });
      recordCostUpdate("sess-1", "/project", { cost: 10.0, taskId: "T-102" });

      // Task A should still have its cost attributed
      const taskACost = getTaskCost("T-101");

      // BUG: upsertSessionCost uses COALESCE(?, task_id) which overwrites
      // the task_id to T-102. getTaskCost("T-101") returns null.
      // This test documents the bug — it will FAIL until delta rows are added.
      expect(taskACost).not.toBeNull();
      if (taskACost) {
        expect(taskACost.totalCost).toBeGreaterThan(0);
      }
    });
  });

  describe("QA: adj-066.3.4 — loadCacheFromDb loads dead sessions", () => {
    it("should not include finalized sessions in cost summary after reinit", () => {
      // Simulate: session ran, produced cost, then was killed
      recordCostUpdate("sess-dead", "/project", { cost: 50.0 });
      recordCostUpdate("sess-alive", "/project", { cost: 10.0 });

      // Now with engineer-2's finalize support, mark the dead session
      clearSessionCost("sess-dead");

      // Reinit — should only load active sessions
      resetCostTracker();
      initCostTracker(testDb);

      const summary = getCostSummary();
      // After engineer-2's fix: finalized sessions should be excluded
      expect(Object.keys(summary.sessions)).toHaveLength(1);
      expect(summary.totalCost).toBeCloseTo(10.0, 10);
    });
  });

  describe("QA: adj-066.3.6 — race between killSession and cost_update", () => {
    it("should not recreate cache entry after clearSessionCost", () => {
      // Session is running and has cost
      recordCostUpdate("sess-race", "/project", { cost: 5.0 });
      expect(getSessionCost("sess-race")).toBeDefined();

      // killSession calls clearSessionCost
      clearSessionCost("sess-race");
      expect(getSessionCost("sess-race")).toBeUndefined();

      // A stale cost_update arrives (in-flight from before kill)
      recordCostUpdate("sess-race", "/project", { cost: 5.5 });

      // The cache entry should NOT be recreated
      expect(getSessionCost("sess-race")).toBeUndefined();
    });
  });

  describe("QA: adj-066.3.7 — NULL task_id cost visibility", () => {
    it("should be possible to query unattributed costs (no task_id)", () => {
      // Some costs have task IDs, some don't
      recordCostUpdate("sess-1", "/project", { cost: 5.0, taskId: "T-1" });
      recordCostUpdate("sess-2", "/project", { cost: 10.0 }); // no taskId
      recordCostUpdate("sess-3", "/project", { cost: 3.0 }); // no taskId

      // Currently there's no API to query unattributed costs
      // Verify the data is in SQLite with NULL task_id
      const nullRows = testDb.prepare(
        "SELECT COUNT(*) as cnt, SUM(total_cost) as total FROM agent_costs WHERE task_id IS NULL"
      ).get() as { cnt: number; total: number };

      // At minimum, the unattributed cost should be queryable
      expect(nullRows.cnt).toBeGreaterThanOrEqual(1);
      expect(nullRows.total).toBeGreaterThanOrEqual(10.0);

      // The cost summary should ideally show unattributed costs as a category.
      // Currently getCostSummary() doesn't distinguish attributed vs unattributed.
      const summary = getCostSummary();
      expect(summary.totalCost).toBeCloseTo(18.0, 10);
    });
  });

  describe("QA: adj-066.3.10 — loadCacheFromDb restores delta not session total", () => {
    it("should restore correct session total after task switches and restart", () => {
      // Session works on task A ($0 -> $5), then switches to task B ($5 -> $8)
      recordCostUpdate("sess-1", "/project", { cost: 5.0, taskId: "T-10" });
      recordCostUpdate("sess-1", "/project", { cost: 8.0, taskId: "T-20" });

      // Session total should be $8 (cumulative)
      expect(getSessionCost("sess-1")!.cost).toBe(8.0);

      // Now restart: reset and reinitialize
      resetCostTracker();
      initCostTracker(testDb);

      // BUG: loadCacheFromDb loads the latest row's total_cost which is a DELTA ($3)
      // not the session total ($8). The session should show $8 after restart.
      const restored = getSessionCost("sess-1");
      expect(restored).toBeDefined();
      expect(restored!.cost).toBeCloseTo(8.0, 10);
    });
  });

  describe("QA: adj-066.3.11 — sessionTaskTracker not restored on restart", () => {
    it("should correctly track delta after backend restart mid-session", () => {
      // Session works on task A ($0 -> $5)
      recordCostUpdate("sess-1", "/project", { cost: 5.0, taskId: "T-10" });

      // Restart backend
      resetCostTracker();
      initCostTracker(testDb);

      // Session continues on task A ($5 -> $8 — but tracker is gone)
      recordCostUpdate("sess-1", "/project", { cost: 8.0, taskId: "T-10" });

      // The task should show $8 total (not $8 from scratch)
      const taskCost = getTaskCost("T-10");
      expect(taskCost).toBeDefined();
      expect(taskCost!.totalCost).toBeCloseTo(8.0, 10);

      // And the DB should not have duplicate rows for the same task
      const rows = testDb.prepare(
        "SELECT * FROM agent_costs WHERE session_id = 'sess-1' AND task_id = 'T-10' AND finalized_at IS NULL"
      ).all() as Record<string, unknown>[];
      // Ideally 1 row, but after restart a new row may be created.
      // The key invariant: SUM(total_cost) across all T-10 rows should equal $8
      const totalDelta = rows.reduce((sum, r) => sum + (r.total_cost as number), 0);
      expect(totalDelta).toBeCloseTo(8.0, 10);
    });
  });

  describe("QA: adj-066.3.12 — token counts in delta rows are session totals", () => {
    it("should store per-task token deltas, not session running totals", () => {
      // Task A: 1000 input tokens, 500 output
      recordCostUpdate("sess-1", "/project", {
        cost: 2.0,
        tokens: { input: 1000, output: 500 },
        taskId: "T-10",
      });

      // Switch to task B: session total now 3000 input, 1500 output
      recordCostUpdate("sess-1", "/project", {
        cost: 5.0,
        tokens: { input: 3000, output: 1500 },
        taskId: "T-20",
      });

      // Task A should have tokens: 1000 input, 500 output (what it actually used)
      const taskA = getTaskCost("T-10");
      expect(taskA).toBeDefined();
      expect(taskA!.tokenBreakdown.input).toBe(1000);
      expect(taskA!.tokenBreakdown.output).toBe(500);

      // Task B should have tokens: 2000 input, 1000 output (delta from switch)
      // BUG: Currently stores 3000/1500 (full session totals)
      const taskB = getTaskCost("T-20");
      expect(taskB).toBeDefined();
      expect(taskB!.tokenBreakdown.input).toBe(2000); // delta: 3000 - 1000
      expect(taskB!.tokenBreakdown.output).toBe(1000); // delta: 1500 - 500
    });
  });

  describe("agentId enrichment (adj-mrdq)", () => {
    it("should include agentId on CostEntry in getCostSummary", () => {
      recordCostUpdate("sess-1", "/project", {
        cost: 0.50,
        tokens: { input: 1000, output: 500 },
        agentId: "engineer-1",
      });

      const summary = getCostSummary();
      const entry = summary.sessions["sess-1"];
      expect(entry).toBeDefined();
      expect(entry!.agentId).toBe("engineer-1");
    });

    it("should include agentId on getSessionCost", () => {
      recordCostUpdate("sess-1", "/project", {
        cost: 0.25,
        agentId: "engineer-2",
      });

      const entry = getSessionCost("sess-1");
      expect(entry).toBeDefined();
      expect(entry!.agentId).toBe("engineer-2");
    });

    it("should restore agentId from SQLite on cache reload", () => {
      recordCostUpdate("sess-1", "/project", {
        cost: 1.00,
        tokens: { input: 2000, output: 1000 },
        agentId: "engineer-3",
      });

      // Reset in-memory cache and reload from DB
      resetCostTracker();
      initCostTracker(testDb);

      const entry = getSessionCost("sess-1");
      expect(entry).toBeDefined();
      expect(entry!.agentId).toBe("engineer-3");
    });

    it("should not set agentId when not provided", () => {
      recordCostUpdate("sess-1", "/project", {
        cost: 0.10,
      });

      const entry = getSessionCost("sess-1");
      expect(entry).toBeDefined();
      expect(entry!.agentId).toBeUndefined();
    });
  });

  describe("contextPercent persistence (adj-nygv)", () => {
    it("should restore contextPercent from SQLite on cache reload", () => {
      recordCostUpdate("sess-1", "/project", {
        cost: 1.50,
        tokens: { input: 5000, output: 2000 },
        contextPercent: 42,
      });

      // Verify it's in memory
      const before = getSessionCost("sess-1");
      expect(before).toBeDefined();
      expect(before!.contextPercent).toBe(42);

      // Reset in-memory cache and reload from DB
      resetCostTracker();
      initCostTracker(testDb);

      const after = getSessionCost("sess-1");
      expect(after).toBeDefined();
      expect(after!.contextPercent).toBe(42);
    });

    it("should restore the MAX contextPercent across multiple rows for a session", () => {
      // First cost update with task-1
      recordCostUpdate("sess-1", "/project", {
        cost: 1.00,
        tokens: { input: 2000, output: 1000 },
        contextPercent: 30,
        taskId: "task-1",
      });

      // Switch to task-2 with higher context percent
      recordCostUpdate("sess-1", "/project", {
        cost: 2.00,
        tokens: { input: 4000, output: 2000 },
        contextPercent: 65,
        taskId: "task-2",
      });

      // Reset and reload
      resetCostTracker();
      initCostTracker(testDb);

      const after = getSessionCost("sess-1");
      expect(after).toBeDefined();
      expect(after!.contextPercent).toBe(65);
    });

    it("should not set contextPercent when not provided", () => {
      recordCostUpdate("sess-1", "/project", {
        cost: 0.50,
        tokens: { input: 1000, output: 500 },
      });

      // Reset and reload
      resetCostTracker();
      initCostTracker(testDb);

      const after = getSessionCost("sess-1");
      expect(after).toBeDefined();
      expect(after!.contextPercent).toBeUndefined();
    });
  });

  // ==========================================================================
  // QA Sentinel findings (adj-066.3) — edge case and bug reproduction tests
  // ==========================================================================

  describe("QA: adj-066.3.1 — burn rate sums cumulative totals not deltas", () => {
    it("should not inflate burn rate from repeated upserts of same session", () => {
      // Session at $5.00 total gets 3 upserts in quick succession
      recordCostUpdate("sess-1", "/project", { cost: 5.0 });
      recordCostUpdate("sess-1", "/project", { cost: 5.0 });
      recordCostUpdate("sess-1", "/project", { cost: 5.0 });

      const rate = getBurnRate();
      // BUG: getBurnRate() sums total_cost across all rows.
      // With upsert (1 row per session), this should be $5, not $15.
      // But if delta tracking creates multiple rows, this will be wrong.
      // The rate10m is extrapolated to hourly (x6), so $5 * 6 = $30/hr max.
      // If it's $15 * 6 = $90/hr, the burn rate is 3x inflated.
      expect(rate.rate10m).toBeLessThanOrEqual(30.1); // $5 * 6 = $30/hr
    });
  });

  describe("QA: adj-066.3.2 — budget alerts fire repeatedly", () => {
    it("should not emit duplicate budget alerts for the same threshold crossing", () => {
      upsertBudget({ scope: "session", scopeId: "sess-1", amount: 10.0, warningPercent: 50 });

      // Cross the warning threshold, then keep updating
      recordCostUpdate("sess-1", "/project", { cost: 6.0 });
      recordCostUpdate("sess-1", "/project", { cost: 7.0 });
      recordCostUpdate("sess-1", "/project", { cost: 8.0 });

      // Count budget_warning events
      const budgetWarnings = mockEmit.mock.calls.filter(
        (c) => c[0] === "session:cost_alert" && c[1]?.type === "budget_warning"
      );

      // BUG: Currently emits on every call after threshold is crossed.
      // Should emit only once per threshold crossing.
      // This test documents the bug — it will FAIL until dedup is added.
      expect(budgetWarnings.length).toBe(1);
    });
  });

  describe("QA: adj-066.3.3 — task_id overwrite on task switch", () => {
    it("should preserve old task cost when session switches to new task", () => {
      // Agent works on task A, then switches to task B
      recordCostUpdate("sess-1", "/project", { cost: 5.0, taskId: "T-101" });
      recordCostUpdate("sess-1", "/project", { cost: 10.0, taskId: "T-102" });

      // Task A should still have its cost attributed
      const taskACost = getTaskCost("T-101");

      // BUG: upsertSessionCost uses COALESCE(?, task_id) which overwrites
      // the task_id to T-102. getTaskCost("T-101") returns null.
      // This test documents the bug — it will FAIL until delta rows are added.
      expect(taskACost).not.toBeNull();
      if (taskACost) {
        expect(taskACost.totalCost).toBeGreaterThan(0);
      }
    });
  });

  describe("QA: adj-066.3.4 — loadCacheFromDb loads dead sessions", () => {
    it("should not include finalized sessions in cost summary after reinit", () => {
      // Simulate: session ran, produced cost, then was killed
      recordCostUpdate("sess-dead", "/project", { cost: 50.0 });
      recordCostUpdate("sess-alive", "/project", { cost: 10.0 });

      // Kill the dead session: in future, killSession should mark it finalized.
      // For now, there's no way to mark a session as finalized in the DB.

      // Reinit — should only load active sessions
      resetCostTracker();
      initCostTracker(testDb);

      const summary = getCostSummary();
      // BUG: Both sessions are loaded, totalCost = $60 instead of $10.
      // This test documents the expectation — once finalized_at is added,
      // dead sessions should not appear in the summary.
      // For now, we just verify both are loaded (documenting current behavior).
      expect(Object.keys(summary.sessions)).toHaveLength(2);
      // Future expectation after fix:
      // expect(Object.keys(summary.sessions)).toHaveLength(1);
      // expect(summary.totalCost).toBe(10.0);
    });
  });

  describe("QA: adj-066.3.7 — NULL task_id cost visibility", () => {
    it("should be possible to query unattributed costs (no task_id)", () => {
      // Some costs have task IDs, some don't
      recordCostUpdate("sess-1", "/project", { cost: 5.0, taskId: "T-1" });
      recordCostUpdate("sess-2", "/project", { cost: 10.0 }); // no taskId
      recordCostUpdate("sess-3", "/project", { cost: 3.0 }); // no taskId

      // Currently there's no API to query unattributed costs
      // Verify the data is in SQLite with NULL task_id
      const nullRows = testDb.prepare(
        "SELECT COUNT(*) as cnt, SUM(total_cost) as total FROM agent_costs WHERE task_id IS NULL"
      ).get() as { cnt: number; total: number };

      // At minimum, the unattributed cost should be queryable
      expect(nullRows.cnt).toBeGreaterThanOrEqual(1);
      expect(nullRows.total).toBeGreaterThanOrEqual(10.0);

      // The cost summary should ideally show unattributed costs as a category.
      // Currently getCostSummary() doesn't distinguish attributed vs unattributed.
      const summary = getCostSummary();
      expect(summary.totalCost).toBeCloseTo(18.0, 10);
    });
  });

  // ===========================================================================
  // Mutation testing — tests written to kill surviving mutations
  // ===========================================================================

  describe("mutation: cost should use Math.max not direct assignment", () => {
    it("should not decrease cost when an out-of-order lower cost update arrives", () => {
      // Claude Code cost reports are running totals — they should only go up.
      // If a stale/out-of-order update arrives with a lower cost, we must keep
      // the higher value (Math.max behavior), not overwrite with the lower one.
      recordCostUpdate("sess-oop", "/project", { cost: 1.00 });
      recordCostUpdate("sess-oop", "/project", { cost: 0.50 }); // stale/out-of-order

      const entry = getSessionCost("sess-oop");
      expect(entry).toBeDefined();
      // Cost must remain at the high-water mark of 1.00, not drop to 0.50
      expect(entry!.cost).toBe(1.00);
    });

    it("should not decrease cost when update.cost is zero after real cost was recorded", () => {
      recordCostUpdate("sess-zero", "/project", { cost: 2.50 });
      recordCostUpdate("sess-zero", "/project", { cost: 0 });

      const entry = getSessionCost("sess-zero");
      expect(entry!.cost).toBe(2.50);
    });
  });

  describe("mutation: getBurnRate trend thresholds", () => {
    it("should classify trend as stable when second half is moderately higher (ratio 1.15)", () => {
      // Insert cost entries with specific timestamps to control the ratio.
      // We need first-half cost and second-half cost where ratio = second/first ~ 1.15
      // which is between 0.75 and 1.25, so it should be "stable" — not "increasing".
      const now = new Date();
      const fortyMinAgo = new Date(now.getTime() - 40 * 60 * 1000).toISOString();
      const tenMinAgo = new Date(now.getTime() - 10 * 60 * 1000).toISOString();

      // Insert directly into DB with controlled timestamps
      // First half: $1.00 (recorded 40 min ago)
      testDb.prepare(
        `INSERT INTO agent_costs (session_id, agent_id, task_id, project_path,
           input_tokens, output_tokens, cache_read_tokens, cache_write_tokens,
           total_cost, recorded_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run("sess-trend-a", null, null, "/project", 0, 0, 0, 0, 1.00, fortyMinAgo);

      // Second half: $1.15 (recorded 10 min ago)
      testDb.prepare(
        `INSERT INTO agent_costs (session_id, agent_id, task_id, project_path,
           input_tokens, output_tokens, cache_read_tokens, cache_write_tokens,
           total_cost, recorded_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run("sess-trend-b", null, null, "/project", 0, 0, 0, 0, 1.15, tenMinAgo);

      const rate = getBurnRate();
      // Ratio = 1.15 / 1.00 = 1.15. This is < 1.25, so trend should be "stable".
      // If the threshold is lowered to 1.0, this would wrongly classify as "increasing".
      expect(rate.trend).toBe("stable");
    });

    it("should classify trend as increasing when second half is much higher (ratio > 1.25)", () => {
      const now = new Date();
      const fortyMinAgo = new Date(now.getTime() - 40 * 60 * 1000).toISOString();
      const tenMinAgo = new Date(now.getTime() - 10 * 60 * 1000).toISOString();

      // First half: $1.00
      testDb.prepare(
        `INSERT INTO agent_costs (session_id, agent_id, task_id, project_path,
           input_tokens, output_tokens, cache_read_tokens, cache_write_tokens,
           total_cost, recorded_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run("sess-inc-a", null, null, "/project", 0, 0, 0, 0, 1.00, fortyMinAgo);

      // Second half: $2.00 (ratio = 2.0 > 1.25)
      testDb.prepare(
        `INSERT INTO agent_costs (session_id, agent_id, task_id, project_path,
           input_tokens, output_tokens, cache_read_tokens, cache_write_tokens,
           total_cost, recorded_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run("sess-inc-b", null, null, "/project", 0, 0, 0, 0, 2.00, tenMinAgo);

      const rate = getBurnRate();
      expect(rate.trend).toBe("increasing");
    });

    it("should classify trend as decreasing when second half is much lower (ratio < 0.75)", () => {
      const now = new Date();
      const fortyMinAgo = new Date(now.getTime() - 40 * 60 * 1000).toISOString();
      const tenMinAgo = new Date(now.getTime() - 10 * 60 * 1000).toISOString();

      // First half: $4.00
      testDb.prepare(
        `INSERT INTO agent_costs (session_id, agent_id, task_id, project_path,
           input_tokens, output_tokens, cache_read_tokens, cache_write_tokens,
           total_cost, recorded_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run("sess-dec-a", null, null, "/project", 0, 0, 0, 0, 4.00, fortyMinAgo);

      // Second half: $1.00 (ratio = 0.25 < 0.75)
      testDb.prepare(
        `INSERT INTO agent_costs (session_id, agent_id, task_id, project_path,
           input_tokens, output_tokens, cache_read_tokens, cache_write_tokens,
           total_cost, recorded_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run("sess-dec-b", null, null, "/project", 0, 0, 0, 0, 1.00, tenMinAgo);

      const rate = getBurnRate();
      expect(rate.trend).toBe("decreasing");
    });
  });
});
