/**
 * Tests for VALIDATE phase behavior in auto-develop loop.
 *
 * Covers:
 * - buildValidateReason content (acceptance criteria, integration gaps, end-to-end)
 * - QA_SENTINEL_PROMPT_TEMPLATE structure
 *
 * The gate that keeps the loop in VALIDATE while high-priority tasks are open is
 * covered with its tool, in mcp-auto-develop.test.ts.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock projects-service
vi.mock("../../src/services/projects-service.js", () => ({
  getAutoDevelopProjects: vi.fn().mockReturnValue({ success: true, data: [] }),
  getProject: vi.fn().mockReturnValue({ success: false }),
  pauseAutoDevelop: vi.fn(),
  clearAutoDevelopPause: vi.fn(),
  enableAutoDevelop: vi.fn().mockReturnValue({ success: true }),
  disableAutoDevelop: vi.fn().mockReturnValue({ success: true }),
  setVisionContext: vi.fn().mockReturnValue({ success: true }),
}));

// Mock event-bus
vi.mock("../../src/services/event-bus.js", () => ({
  getEventBus: () => ({ emit: vi.fn() }),
}));

// Mock confidence-engine
vi.mock("../../src/services/confidence-engine.js", () => ({
  classifyConfidence: (score: number) => {
    if (score >= 80) return "accept";
    if (score >= 60) return "refine";
    if (score >= 40) return "escalate";
    return "dismiss";
  },
  computeConfidenceScore: () => 80,
}));

// Mock utils
vi.mock("../../src/utils/index.js", () => ({
  logError: vi.fn(),
  logInfo: vi.fn(),
  logWarn: vi.fn(),
}));

// Mock escalation-builder
vi.mock("../../src/services/escalation-builder.js", () => ({
  buildEscalationMessage: () => ({ body: "escalation" }),
}));

// Mock auto-develop-status
vi.mock("../../src/services/auto-develop-status.js", () => ({
  buildAutoDevelopStatus: vi.fn().mockReturnValue({}),
}));

// Mock mcp-server
vi.mock("../../src/services/mcp-server.js", () => ({
  getAgentBySession: vi.fn().mockReturnValue("test-agent"),
  resolveToolProjectContext: vi.fn().mockReturnValue({
    projectId: "proj-123",
    projectName: "test-project",
    projectPath: "/tmp/test",
  }),
}));

import {
  buildPhaseReason,
  QA_SENTINEL_PROMPT_TEMPLATE,
} from "../../src/services/adjutant/behaviors/auto-develop-loop.js";
import type { ProposalStore } from "../../src/services/proposal-store.js";
import type { AutoDevelopStore, AutoDevelopCycle } from "../../src/services/auto-develop-store.js";
import type { AdjutantState } from "../../src/services/adjutant/state-store.js";

// ---------------------------------------------------------------------------
// Mock factories
// ---------------------------------------------------------------------------

function createMockProposalStore(): ProposalStore {
  return {
    getProposals: vi.fn().mockReturnValue([]),
    getProposal: vi.fn().mockReturnValue(null),
    getProposalsByConfidenceRange: vi.fn().mockReturnValue([]),
    setConfidenceScore: vi.fn(),
    createProposal: vi.fn(),
    updateProposal: vi.fn(),
  } as unknown as ProposalStore;
}

function createMockAutoDevelopStore(): AutoDevelopStore {
  const mockCycle: AutoDevelopCycle = {
    id: "cycle-1",
    projectId: "proj-123",
    phase: "validate",
    startedAt: new Date().toISOString(),
    completedAt: null,
    proposalsGenerated: 1,
    proposalsAccepted: 1,
    proposalsEscalated: 0,
    proposalsDismissed: 0,
  };
  return {
    getActiveCycle: vi.fn().mockReturnValue(mockCycle),
    startCycle: vi.fn().mockReturnValue(mockCycle),
    updateCycle: vi.fn(),
    completeCycle: vi.fn(),
    getCycleHistory: vi.fn().mockReturnValue([]),
  } as unknown as AutoDevelopStore;
}

function createMockState(): AdjutantState {
  const meta: Record<string, string> = {};
  return {
    getMeta: vi.fn((key: string) => meta[key] ?? null),
    setMeta: vi.fn((key: string, value: string) => { meta[key] = value; }),
    logDecision: vi.fn(),
    countActiveSpawns: vi.fn().mockReturnValue(0),
  } as unknown as AdjutantState;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("VALIDATE phase behavior", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  // =========================================================================
  // adj-152.2.1 — buildValidateReason
  // =========================================================================

  describe("buildValidateReason", () => {
    it("should include instructions about acceptance criteria lookup", () => {
      const proposalStore = createMockProposalStore();
      const autoDevelopStore = createMockAutoDevelopStore();
      const state = createMockState();

      const reason = buildPhaseReason(
        "proj-123",
        "test-project",
        "validate",
        proposalStore,
        autoDevelopStore,
        state,
      );

      expect(reason).toContain("ACCEPTANCE CRITERIA");
      expect(reason).toContain("spec.md");
      expect(reason).toContain("proposal description");
    });

    it("should include instructions about integration gap checks", () => {
      const proposalStore = createMockProposalStore();
      const autoDevelopStore = createMockAutoDevelopStore();
      const state = createMockState();

      const reason = buildPhaseReason(
        "proj-123",
        "test-project",
        "validate",
        proposalStore,
        autoDevelopStore,
        state,
      );

      expect(reason).toContain("integration gap");
      // Check for specific integration gap examples
      expect(reason).toContain("wired together");
    });

    it("should include end-to-end verification instructions", () => {
      const proposalStore = createMockProposalStore();
      const autoDevelopStore = createMockAutoDevelopStore();
      const state = createMockState();

      const reason = buildPhaseReason(
        "proj-123",
        "test-project",
        "validate",
        proposalStore,
        autoDevelopStore,
        state,
      );

      expect(reason).toContain("END-TO-END");
      expect(reason).toContain("user would experience");
    });

    it("should reference QA_SENTINEL_PROMPT_TEMPLATE for spawning", () => {
      const proposalStore = createMockProposalStore();
      const autoDevelopStore = createMockAutoDevelopStore();
      const state = createMockState();

      const reason = buildPhaseReason(
        "proj-123",
        "test-project",
        "validate",
        proposalStore,
        autoDevelopStore,
        state,
      );

      expect(reason).toContain("QA_SENTINEL_PROMPT_TEMPLATE");
      expect(reason).toContain("{{acceptance_criteria}}");
      expect(reason).toContain("{{task_id}}");
    });

    it("should say that open high-priority tasks block advancement", () => {
      const proposalStore = createMockProposalStore();
      const autoDevelopStore = createMockAutoDevelopStore();
      const state = createMockState();

      const reason = buildPhaseReason(
        "proj-123",
        "test-project",
        "validate",
        proposalStore,
        autoDevelopStore,
        state,
      );

      expect(reason).toContain("BLOCK while the project has open high-priority tasks");
    });
  });

  // =========================================================================
  // adj-152.2.2 — QA_SENTINEL_PROMPT_TEMPLATE
  // =========================================================================

  describe("QA_SENTINEL_PROMPT_TEMPLATE", () => {
    it("should contain acceptance criteria placeholder", () => {
      expect(QA_SENTINEL_PROMPT_TEMPLATE).toContain("{{acceptance_criteria}}");
    });

    it("should contain task ID placeholder", () => {
      expect(QA_SENTINEL_PROMPT_TEMPLATE).toContain("{{task_id}}");
    });

    it("should include instructions for running the app", () => {
      expect(QA_SENTINEL_PROMPT_TEMPLATE).toContain("Run the app");
    });

    it("should tell QA to file each failure as a high-priority subtask", () => {
      expect(QA_SENTINEL_PROMPT_TEMPLATE).toContain("create_task(");
      expect(QA_SENTINEL_PROMPT_TEMPLATE).toContain('parentId: "{{task_id}}"');
      expect(QA_SENTINEL_PROMPT_TEMPLATE).toContain('priority: "high"');
    });

    it("should include instructions for reporting findings via send_message", () => {
      expect(QA_SENTINEL_PROMPT_TEMPLATE).toContain("send_message");
      expect(QA_SENTINEL_PROMPT_TEMPLATE).toContain("VALIDATION PASSED");
      expect(QA_SENTINEL_PROMPT_TEMPLATE).toContain("VALIDATION FAILED");
    });

    it("should include integration gap check instructions", () => {
      expect(QA_SENTINEL_PROMPT_TEMPLATE).toContain("integration gap");
    });
  });
});
