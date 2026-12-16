import { describe, it, expect } from "vitest";

import { estimateContextPercent } from "../../src/services/cost-tracker.js";
import type { CostEntry } from "../../src/services/cost-tracker.js";

// ============================================================================
// Test Helpers
// ============================================================================

function makeCostEntry(overrides: Partial<CostEntry> = {}): CostEntry {
  return {
    sessionId: "sess-1",
    projectPath: "/tmp/project",
    tokens: { input: 50000, output: 10000, cacheRead: 20000, cacheWrite: 5000 },
    cost: 1.25,
    lastUpdated: new Date().toISOString(),
    ...overrides,
  };
}

// ============================================================================
// estimateContextPercent tests
// ============================================================================

describe("estimateContextPercent", () => {
  const realEstimateContextPercent = estimateContextPercent;

  it("should return 0 for zero tokens", () => {
    const entry = makeCostEntry({
      tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    });
    expect(realEstimateContextPercent(entry)).toBe(0);
  });

  it("should calculate percentage from input + output + cacheRead tokens", () => {
    // 50000 + 10000 + 20000 = 80000 out of 200000 = 40%
    const entry = makeCostEntry({
      tokens: { input: 50000, output: 10000, cacheRead: 20000, cacheWrite: 5000 },
    });
    expect(realEstimateContextPercent(entry)).toBe(40);
  });

  it("should cap at 100 when tokens exceed context limit", () => {
    const entry = makeCostEntry({
      tokens: { input: 150000, output: 80000, cacheRead: 50000, cacheWrite: 0 },
    });
    // 150000 + 80000 + 50000 = 280000 > 200000 → capped at 100
    expect(realEstimateContextPercent(entry)).toBe(100);
  });

  it("should use custom context limit when provided", () => {
    const entry = makeCostEntry({
      tokens: { input: 5000, output: 3000, cacheRead: 2000, cacheWrite: 0 },
    });
    // 5000 + 3000 + 2000 = 10000 out of 100000 = 10%
    expect(realEstimateContextPercent(entry, 100_000)).toBe(10);
  });

  it("should round to nearest integer", () => {
    const entry = makeCostEntry({
      tokens: { input: 33333, output: 0, cacheRead: 0, cacheWrite: 0 },
    });
    // 33333 / 200000 = 16.6665 → 17
    expect(realEstimateContextPercent(entry)).toBe(17);
  });

  it("should not include cacheWrite in calculation", () => {
    const entryWithWrite = makeCostEntry({
      tokens: { input: 50000, output: 10000, cacheRead: 20000, cacheWrite: 100000 },
    });
    const entryWithoutWrite = makeCostEntry({
      tokens: { input: 50000, output: 10000, cacheRead: 20000, cacheWrite: 0 },
    });
    expect(realEstimateContextPercent(entryWithWrite)).toBe(
      realEstimateContextPercent(entryWithoutWrite)
    );
  });

  it("should return exactly 50 at the 50% boundary", () => {
    const entry = makeCostEntry({
      tokens: { input: 100000, output: 0, cacheRead: 0, cacheWrite: 0 },
    });
    // 100000 / 200000 = 50%
    expect(realEstimateContextPercent(entry)).toBe(50);
  });

  it("should return exactly 100 at the cap boundary", () => {
    const entry = makeCostEntry({
      tokens: { input: 200000, output: 0, cacheRead: 0, cacheWrite: 0 },
    });
    // 200000 / 200000 = 100% (exactly at limit)
    expect(realEstimateContextPercent(entry)).toBe(100);
  });
});

// ============================================================================
// CrewMember cost enrichment tests
// ============================================================================
