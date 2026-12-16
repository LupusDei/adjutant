import { describe, it, expect, vi, beforeEach } from "vitest";

// Suppress logging
vi.mock("../../src/utils/index.js", () => ({
  logInfo: vi.fn(),
  logWarn: vi.fn(),
  logError: vi.fn(),
  logDebug: vi.fn(),
}));

// Mock session bridge
const mockBridgeCreateSession = vi.fn();
const mockDiscoverSessions = vi.fn();
const mockRegistrySave = vi.fn();
const mockFindByTmuxSession = vi.fn();
const mockExportEnvVars = vi.fn();
const mockLifecycle = { discoverSessions: mockDiscoverSessions, exportEnvVars: mockExportEnvVars };
const mockRegistry = {
  findByTmuxSession: mockFindByTmuxSession,
  save: mockRegistrySave,
};
const mockBridge = {
  lifecycle: mockLifecycle,
  registry: mockRegistry,
  createSession: mockBridgeCreateSession,
  init: vi.fn(),
};

vi.mock("../../src/services/session-bridge.js", () => ({
  getSessionBridge: () => mockBridge,
}));

// Mock tmux
const mockListTmuxSessions = vi.fn();
vi.mock("../../src/services/tmux.js", () => ({
  listTmuxSessions: () => mockListTmuxSessions(),
}));

// Mock persona service
const mockGetPersonaByCallsign = vi.fn();
vi.mock("../../src/services/persona-service.js", () => ({
  getPersonaService: () => ({
    getPersonaByCallsign: mockGetPersonaByCallsign,
  }),
}));

// Mock worktree service (adj-182.5) — never run real git in unit tests.
const mockProvisionAgentWorktree = vi.fn();
vi.mock("../../src/services/worktree-service.js", () => ({
  provisionAgentWorktree: (...args: unknown[]) => mockProvisionAgentWorktree(...args),
}));

import {
  spawnAgent,
  isAgentAlive,
  getAgentTmuxSession,
} from "../../src/services/agent-spawner-service.js";

import { logInfo, logWarn } from "../../src/utils/index.js";

describe("agent-spawner-service", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  // ==========================================================================
  // getAgentTmuxSession
  // ==========================================================================

  describe("getAgentTmuxSession", () => {
    it("should compute correct session name", () => {
      expect(getAgentTmuxSession("foo")).toBe("adj-swarm-foo");
    });

    it("should handle multi-word names", () => {
      expect(getAgentTmuxSession("adjutant-coordinator")).toBe(
        "adj-swarm-adjutant-coordinator"
      );
    });
  });

  // ==========================================================================
  // spawnAgent
  // ==========================================================================

  describe("spawnAgent", () => {
    it("should spawn agent via session bridge createSession", async () => {
      mockListTmuxSessions.mockResolvedValue(new Set());
      mockBridgeCreateSession.mockResolvedValue({
        success: true,
        sessionId: "s1",
      });

      await spawnAgent({
        name: "test-agent",
        projectPath: "/tmp/project",
      });

      expect(mockBridgeCreateSession).toHaveBeenCalledOnce();
      expect(mockBridgeCreateSession).toHaveBeenCalledWith(
        expect.objectContaining({
          name: "test-agent",
          projectPath: "/tmp/project",
          mode: "swarm",
        })
      );
    });

    it("should provision a worktree and root the session there when isolation='worktree' (adj-182.5)", async () => {
      mockListTmuxSessions.mockResolvedValue(new Set());
      mockBridgeCreateSession.mockResolvedValue({ success: true, sessionId: "s-wt" });
      mockProvisionAgentWorktree.mockResolvedValue("/tmp/project/worktrees/test-agent");

      await spawnAgent({ name: "test-agent", projectPath: "/tmp/project", isolation: "worktree" });

      expect(mockProvisionAgentWorktree).toHaveBeenCalledWith("/tmp/project", "test-agent");
      // The agent's cwd is its worktree — not the watched canonical checkout.
      expect(mockBridgeCreateSession).toHaveBeenCalledWith(
        expect.objectContaining({ projectPath: "/tmp/project/worktrees/test-agent" }),
      );
    });

    it("should NOT provision a worktree when isolation is unset (coordinator/system default) (adj-182.5)", async () => {
      mockListTmuxSessions.mockResolvedValue(new Set());
      mockBridgeCreateSession.mockResolvedValue({ success: true, sessionId: "s-none" });

      await spawnAgent({ name: "coordinator", projectPath: "/tmp/project" });

      expect(mockProvisionAgentWorktree).not.toHaveBeenCalled();
      expect(mockBridgeCreateSession).toHaveBeenCalledWith(
        expect.objectContaining({ projectPath: "/tmp/project" }),
      );
    });

    it("should fall back to the canonical checkout when worktree provisioning fails (adj-182.5)", async () => {
      mockListTmuxSessions.mockResolvedValue(new Set());
      mockBridgeCreateSession.mockResolvedValue({ success: true, sessionId: "s-fb" });
      mockProvisionAgentWorktree.mockResolvedValue(null); // provisioning failed → fail-open

      await spawnAgent({ name: "test-agent", projectPath: "/tmp/project", isolation: "worktree" });

      expect(mockProvisionAgentWorktree).toHaveBeenCalledOnce();
      expect(mockBridgeCreateSession).toHaveBeenCalledWith(
        expect.objectContaining({ projectPath: "/tmp/project" }),
      );
    });

    it("should inject personaPrompt into the initial prompt so the persona reaches turn-1 context (adj-j0jpz)", async () => {
      mockListTmuxSessions.mockResolvedValue(new Set());
      mockBridgeCreateSession.mockResolvedValue({ success: true, sessionId: "s-persona" });

      await spawnAgent({
        name: "tassadar",
        projectPath: "/tmp/syl",
        isolation: "worktree",
        agentFile: "tassadar",
        personaPrompt: "You are Tassadar. Templar judgment, executor of the fleet.",
        initialPrompt: "Work on adj-999.",
      });

      const call = mockBridgeCreateSession.mock.calls[0][0];
      // The persona must be in the prompt (project-agnostic delivery), before the task.
      expect(call.initialPrompt).toContain("You are Tassadar.");
      expect(call.initialPrompt).toContain("Work on adj-999.");
      expect(call.initialPrompt.indexOf("You are Tassadar.")).toBeLessThan(
        call.initialPrompt.indexOf("Work on adj-999."),
      );
    });

    it("should NOT inject a genesis prompt when a personaPrompt is provided (mutually exclusive) (adj-j0jpz)", async () => {
      mockListTmuxSessions.mockResolvedValue(new Set());
      mockBridgeCreateSession.mockResolvedValue({ success: true, sessionId: "s-nogen" });

      await spawnAgent({
        name: "tassadar",
        projectPath: "/tmp/syl",
        agentFile: "tassadar",
        personaPrompt: "You are Tassadar.",
      });

      // Genesis resolution (getPersonaByCallsign) must not run — persona is already known.
      expect(mockGetPersonaByCallsign).not.toHaveBeenCalled();
      const call = mockBridgeCreateSession.mock.calls[0][0];
      expect(call.initialPrompt).toContain("You are Tassadar.");
    });

    it("should pass the task on unchanged when the callsign already has a persona", async () => {
      mockListTmuxSessions.mockResolvedValue(new Set());
      mockBridgeCreateSession.mockResolvedValue({ success: true, sessionId: "s1" });
      mockGetPersonaByCallsign.mockReturnValue({ id: "p1", name: "Test" });

      await spawnAgent({ name: "test-agent", projectPath: "/tmp/project", initialPrompt: "Do the work" });

      expect(mockBridgeCreateSession).toHaveBeenCalledWith(
        expect.objectContaining({ initialPrompt: "Do the work" }),
      );
    });

    it("should return success with sessionId on successful spawn", async () => {
      mockListTmuxSessions.mockResolvedValue(new Set());
      mockBridgeCreateSession.mockResolvedValue({
        success: true,
        sessionId: "session-123",
      });

      const result = await spawnAgent({
        name: "test-agent",
        projectPath: "/tmp/project",
      });

      expect(result.success).toBe(true);
      expect(result.sessionId).toBe("session-123");
      expect(result.tmuxSession).toBe("adj-swarm-test-agent");
    });

    it("should skip spawn if tmux session already exists", async () => {
      mockListTmuxSessions.mockResolvedValue(
        new Set(["adj-swarm-test-agent", "adj-swarm-other"])
      );
      mockFindByTmuxSession.mockReturnValue({ name: "test-agent" });

      const result = await spawnAgent({
        name: "test-agent",
        projectPath: "/tmp/project",
      });

      expect(result.success).toBe(true);
      expect(mockBridgeCreateSession).not.toHaveBeenCalled();
    });

    it("should re-export persona env var on respawn when persona exists", async () => {
      mockListTmuxSessions.mockResolvedValue(
        new Set(["adj-swarm-test-agent"])
      );
      mockFindByTmuxSession.mockReturnValue({ name: "test-agent" });
      mockGetPersonaByCallsign.mockReturnValue({ id: "persona-123", name: "Test Persona" });
      mockExportEnvVars.mockResolvedValue(undefined);

      const result = await spawnAgent({
        name: "test-agent",
        projectPath: "/tmp/project",
      });

      expect(result.success).toBe(true);
      expect(mockExportEnvVars).toHaveBeenCalledWith(
        "adj-swarm-test-agent",
        expect.objectContaining({ ADJUTANT_PERSONA_ID: "persona-123" })
      );
    });

    it("should not call exportEnvVars on respawn when no persona and no env vars", async () => {
      mockListTmuxSessions.mockResolvedValue(
        new Set(["adj-swarm-test-agent"])
      );
      mockFindByTmuxSession.mockReturnValue({ name: "test-agent" });
      mockGetPersonaByCallsign.mockReturnValue(undefined);

      const result = await spawnAgent({
        name: "test-agent",
        projectPath: "/tmp/project",
      });

      expect(result.success).toBe(true);
      expect(mockExportEnvVars).not.toHaveBeenCalled();
    });

    it("should use caller-provided ADJUTANT_PERSONA_ID over auto-resolved persona", async () => {
      mockListTmuxSessions.mockResolvedValue(
        new Set(["adj-swarm-test-agent"])
      );
      mockFindByTmuxSession.mockReturnValue({ name: "test-agent" });
      // Persona service would return a different ID
      mockGetPersonaByCallsign.mockReturnValue({ id: "auto-456", name: "Auto" });
      mockExportEnvVars.mockResolvedValue(undefined);

      const result = await spawnAgent({
        name: "test-agent",
        projectPath: "/tmp/project",
        envVars: { ADJUTANT_PERSONA_ID: "explicit-789" },
      });

      expect(result.success).toBe(true);
      expect(mockExportEnvVars).toHaveBeenCalledWith(
        "adj-swarm-test-agent",
        expect.objectContaining({ ADJUTANT_PERSONA_ID: "explicit-789" })
      );
      // Should NOT have been overridden by the auto-resolved persona
      const envVarArg = mockExportEnvVars.mock.calls[0][1] as Record<string, string>;
      expect(envVarArg.ADJUTANT_PERSONA_ID).toBe("explicit-789");
    });

    it("should re-register orphaned session via discoverSessions", async () => {
      mockListTmuxSessions.mockResolvedValue(
        new Set(["adj-swarm-test-agent"])
      );
      // First call: not in registry. Second call (after discover): found.
      const rediscovered = {
        name: "adj-swarm-test-agent",
        projectPath: ".",
      };
      mockFindByTmuxSession
        .mockReturnValueOnce(undefined) // Before discover
        .mockReturnValueOnce(rediscovered); // After discover
      mockDiscoverSessions.mockResolvedValue(["s1"]);
      mockRegistrySave.mockResolvedValue(undefined);

      const result = await spawnAgent({
        name: "test-agent",
        projectPath: "/tmp/project",
      });

      expect(mockDiscoverSessions).toHaveBeenCalledWith(
        "adj-swarm-test-agent"
      );
      expect(rediscovered.name).toBe("test-agent");
      expect(rediscovered.projectPath).toBe("/tmp/project");
      expect(mockRegistrySave).toHaveBeenCalled();
      expect(mockBridgeCreateSession).not.toHaveBeenCalled();
      expect(result.success).toBe(true);
    });

    it("should include --agent flag when agentFile provided", async () => {
      mockListTmuxSessions.mockResolvedValue(new Set());
      mockBridgeCreateSession.mockResolvedValue({
        success: true,
        sessionId: "s1",
      });

      await spawnAgent({
        name: "test-agent",
        projectPath: "/tmp/project",
        agentFile: "myagent",
      });

      expect(mockBridgeCreateSession).toHaveBeenCalledWith(
        expect.objectContaining({
          claudeArgs: expect.arrayContaining(["--agent", "myagent"]),
        })
      );
    });

    it("should not include --agent flag when agentFile omitted", async () => {
      mockListTmuxSessions.mockResolvedValue(new Set());
      mockBridgeCreateSession.mockResolvedValue({
        success: true,
        sessionId: "s1",
      });

      await spawnAgent({
        name: "test-agent",
        projectPath: "/tmp/project",
      });

      const callArgs = mockBridgeCreateSession.mock.calls[0][0];
      // claudeArgs should either not exist or not contain "--agent"
      if (callArgs.claudeArgs) {
        expect(callArgs.claudeArgs).not.toContain("--agent");
      }
    });

    it("should merge additional claudeArgs with --agent flag", async () => {
      mockListTmuxSessions.mockResolvedValue(new Set());
      mockBridgeCreateSession.mockResolvedValue({
        success: true,
        sessionId: "s1",
      });

      await spawnAgent({
        name: "test-agent",
        projectPath: "/tmp/project",
        agentFile: "myagent",
        claudeArgs: ["--verbose"],
      });

      const callArgs = mockBridgeCreateSession.mock.calls[0][0];
      expect(callArgs.claudeArgs).toContain("--agent");
      expect(callArgs.claudeArgs).toContain("myagent");
      expect(callArgs.claudeArgs).toContain("--verbose");
    });

    it("should return error on spawn failure", async () => {
      mockListTmuxSessions.mockResolvedValue(new Set());
      mockBridgeCreateSession.mockResolvedValue({
        success: false,
        error: "session limit reached",
      });

      const result = await spawnAgent({
        name: "test-agent",
        projectPath: "/tmp/project",
      });

      expect(result.success).toBe(false);
      expect(result.error).toBe("session limit reached");
    });

    it("should never throw", async () => {
      // Mock everything to throw
      mockListTmuxSessions.mockRejectedValue(new Error("tmux died"));

      // Also make bridge throw if reached
      mockBridgeCreateSession.mockRejectedValue(
        new Error("bridge exploded")
      );

      // Should not throw
      const result = await spawnAgent({
        name: "test-agent",
        projectPath: "/tmp/project",
      });

      expect(result.success).toBe(false);
      expect(result.error).toBeDefined();
    });

    it("should use 'swarm' as default mode", async () => {
      mockListTmuxSessions.mockResolvedValue(new Set());
      mockBridgeCreateSession.mockResolvedValue({
        success: true,
        sessionId: "s1",
      });

      await spawnAgent({
        name: "test-agent",
        projectPath: "/tmp/project",
      });

      expect(mockBridgeCreateSession).toHaveBeenCalledWith(
        expect.objectContaining({ mode: "swarm" })
      );
    });

    it("should pass custom mode through to createSession", async () => {
      mockListTmuxSessions.mockResolvedValue(new Set());
      mockBridgeCreateSession.mockResolvedValue({
        success: true,
        sessionId: "s1",
      });

      await spawnAgent({
        name: "test-agent",
        projectPath: "/tmp/project",
        mode: "standalone",
      });

      expect(mockBridgeCreateSession).toHaveBeenCalledWith(
        expect.objectContaining({ mode: "standalone" })
      );
    });

    it("should log spawn info on success", async () => {
      mockListTmuxSessions.mockResolvedValue(new Set());
      mockBridgeCreateSession.mockResolvedValue({
        success: true,
        sessionId: "s1",
      });

      await spawnAgent({
        name: "test-agent",
        projectPath: "/tmp/project",
      });

      expect(logInfo).toHaveBeenCalledWith(
        "Agent spawned",
        expect.objectContaining({ name: "test-agent", sessionId: "s1" })
      );
    });

    it("should log warning on spawn failure", async () => {
      mockListTmuxSessions.mockResolvedValue(new Set());
      mockBridgeCreateSession.mockResolvedValue({
        success: false,
        error: "limit exceeded",
      });

      await spawnAgent({
        name: "test-agent",
        projectPath: "/tmp/project",
      });

      expect(logWarn).toHaveBeenCalledWith(
        "Agent spawn failed",
        expect.objectContaining({ name: "test-agent", error: "limit exceeded" })
      );
    });
  });

  // ==========================================================================
  // isAgentAlive
  // ==========================================================================

  describe("isAgentAlive", () => {
    it("should return true when session exists", async () => {
      mockListTmuxSessions.mockResolvedValue(
        new Set(["adj-swarm-test-agent", "adj-swarm-other"])
      );

      const alive = await isAgentAlive("test-agent");
      expect(alive).toBe(true);
    });

    it("should return false when session missing", async () => {
      mockListTmuxSessions.mockResolvedValue(
        new Set(["adj-swarm-other"])
      );

      const alive = await isAgentAlive("test-agent");
      expect(alive).toBe(false);
    });

    it("should return false when no tmux sessions exist", async () => {
      mockListTmuxSessions.mockResolvedValue(new Set());

      const alive = await isAgentAlive("test-agent");
      expect(alive).toBe(false);
    });

    it("should return false when listTmuxSessions fails", async () => {
      mockListTmuxSessions.mockRejectedValue(new Error("tmux not running"));

      const alive = await isAgentAlive("test-agent");
      expect(alive).toBe(false);
    });
  });
});
