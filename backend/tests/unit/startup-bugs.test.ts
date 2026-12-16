/**
 * Tests for adj-083: P0 startup bugs.
 *
 * Bug 1: MCP tool registration race condition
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
