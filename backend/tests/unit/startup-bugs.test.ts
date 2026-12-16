/**
 * Tests for adj-083: P0 startup bugs.
 *
 * Bug 1: MCP tool registration race condition
 * Bug 3: Coordinator agent connects as 'unknown'
 * Bug 4: Stale pane auto-heal on every startup (naming drift)
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

// ============================================================================
// Bug 1: MCP tool registration race — createMcpServer without registrar
// ============================================================================

vi.mock("../../src/utils/index.js", () => ({
  logInfo: vi.fn(),
  logWarn: vi.fn(),
  logError: vi.fn(),
  logDebug: vi.fn(),
}));

vi.mock("../../src/services/event-bus.js", () => ({
  getEventBus: () => ({
    emit: vi.fn(),
    on: vi.fn(),
    onAny: vi.fn(),
  }),
}));

vi.mock("../../src/services/mcp-tools/status.js", () => ({
  clearAgentStatus: vi.fn(),
}));

vi.mock("../../src/services/projects-service.js", () => ({
  getProject: vi.fn(),
  listProjects: vi.fn(),
}));

// Mock MCP SDK to avoid import resolution issues in test env
vi.mock("@modelcontextprotocol/sdk/server/mcp.js", () => ({
  McpServer: class MockMcpServer {
    connect = vi.fn();
    close = vi.fn();
  },
}));

vi.mock("@modelcontextprotocol/sdk/server/streamableHttp.js", () => ({
  StreamableHTTPServerTransport: vi.fn(),
}));

vi.mock("@modelcontextprotocol/sdk/shared/transport.js", () => ({}));

describe("Bug 1: MCP tool registration race condition", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it("createMcpServer should throw when toolRegistrar is not set", async () => {
    const { createMcpServer, resetMcpServer } = await import(
      "../../src/services/mcp-server.js"
    );
    resetMcpServer();

    // Without toolRegistrar set, createMcpServer should throw
    // to prevent agents connecting with zero tools
    expect(() => createMcpServer({ agentId: "raynor", attended: false })).toThrow(/tool registrar/i);
  });

  it("createMcpServer should succeed when toolRegistrar is set", async () => {
    const { createMcpServer, setToolRegistrar, resetMcpServer } = await import(
      "../../src/services/mcp-server.js"
    );
    resetMcpServer();

    const mockRegistrar = vi.fn();
    setToolRegistrar(mockRegistrar);

    const server = createMcpServer({ agentId: "raynor", attended: false });
    expect(server).toBeDefined();
    expect(mockRegistrar).toHaveBeenCalledOnce();
  });
});

// ============================================================================
// Bug 3: Coordinator agent connects as 'unknown'
// ============================================================================

// Mock session bridge and tmux for adjutant-spawner tests
const mockBridgeCreateSession = vi.fn();
const mockDiscoverSessions = vi.fn();
const mockRegistrySave = vi.fn();
const mockFindByTmuxSession = vi.fn();
const mockLifecycle = { discoverSessions: mockDiscoverSessions };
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

const mockListTmuxSessions = vi.fn();
vi.mock("../../src/services/tmux.js", () => ({
  listTmuxSessions: () => mockListTmuxSessions(),
}));

describe("Bug 3: Coordinator agent ID", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("spawnAdjutant should pass envVars with ADJUTANT_AGENT_ID", async () => {
    const { spawnAdjutant } = await import(
      "../../src/services/adjutant-spawner.js"
    );

    mockListTmuxSessions.mockResolvedValue(new Set());
    mockBridgeCreateSession.mockResolvedValue({
      success: true,
      sessionId: "s1",
    });

    await spawnAdjutant("/tmp/project");

    expect(mockBridgeCreateSession).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "adjutant-coordinator",
        envVars: expect.objectContaining({
          ADJUTANT_AGENT_ID: "adjutant-coordinator",
        }),
      }),
    );
  });
});

// ============================================================================
// Bug 4: Session naming consistency
// ============================================================================

describe("Bug 4: Session naming consistency", () => {
  it("ADJUTANT_TMUX_SESSION should use adj-swarm-adjutant-coordinator", async () => {
    const { ADJUTANT_TMUX_SESSION } = await import(
      "../../src/services/adjutant-spawner.js"
    );
    // The tmux session name should be consistent: adj-swarm-adjutant-coordinator
    expect(ADJUTANT_TMUX_SESSION).toBe("adj-swarm-adjutant-coordinator");
  });

  it("getAgentTmuxSession should produce consistent names", async () => {
    const { getAgentTmuxSession } = await import(
      "../../src/services/agent-spawner-service.js"
    );
    expect(getAgentTmuxSession("adjutant-coordinator")).toBe(
      "adj-swarm-adjutant-coordinator",
    );
  });
});
