import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock logger before imports
vi.mock("../../src/utils/index.js", () => ({
  logInfo: vi.fn(),
  logWarn: vi.fn(),
  logError: vi.fn(),
  logDebug: vi.fn(),
}));

// Mock event-bus
const { mockBus } = vi.hoisted(() => {
  const mockBus = {
    emit: vi.fn(),
    on: vi.fn(),
    off: vi.fn(),
  };
  return { mockBus };
});

vi.mock("../../src/services/event-bus.js", () => ({
  getEventBus: vi.fn(() => mockBus),
  resetEventBus: vi.fn(),
}));

vi.mock("../../src/services/projects-service.js", () => ({
  listProjects: vi.fn(),
  getProject: vi.fn(),
}));

// Mock MCP SDK
const {
  mockConnect,
  mockClose,
  sessionIdState,
  createdTransports,
} = vi.hoisted(() => {
  const mockConnect = vi.fn().mockResolvedValue(undefined);
  const mockClose = vi.fn().mockResolvedValue(undefined);
  const sessionIdState = { counter: 0 };
  const createdTransports: {
    sessionId: string | undefined;
    onclose?: () => void;
    _onsessioninitialized?: (sessionId: string) => void;
    _onsessionclosed?: (sessionId: string) => void;
    handleRequest: ReturnType<typeof vi.fn>;
    close: ReturnType<typeof vi.fn>;
  }[] = [];
  return { mockConnect, mockClose, sessionIdState, createdTransports };
});

vi.mock("@modelcontextprotocol/sdk/server/mcp.js", () => ({
  McpServer: vi.fn(function () {
    return {
      connect: mockConnect,
      close: mockClose,
      server: {},
    };
  }),
}));

vi.mock("@modelcontextprotocol/sdk/server/streamableHttp.js", () => ({
  StreamableHTTPServerTransport: vi.fn().mockImplementation(function (
    options?: {
      sessionIdGenerator?: () => string;
      onsessioninitialized?: (sessionId: string) => void;
      onsessionclosed?: (sessionId: string) => void;
    },
  ) {
    sessionIdState.counter++;
    const transport = {
      sessionId: undefined as string | undefined,
      onclose: undefined as (() => void) | undefined,
      _onsessioninitialized: options?.onsessioninitialized,
      _onsessionclosed: options?.onsessionclosed,
      _webStandardTransport: {
        _initialized: false,
        sessionId: undefined as string | undefined,
      },
      handleRequest: vi.fn().mockResolvedValue(undefined),
      close: vi.fn().mockResolvedValue(undefined),
      start: vi.fn().mockResolvedValue(undefined),
    };
    createdTransports.push(transport);
    return transport;
  }),
}));

import {
  createMcpServer,
  resetMcpServer,
  getConnectedAgents,
  getAgentBySession,
  getTransportBySession,
  disconnectAgent,
  createSessionTransport,
  setToolRegistrar,
  recoverSession,
  reapStaleSessions,
  isAnonymousSession,
  DISCONNECT_DEBOUNCE_MS,
} from "../../src/services/mcp-server.js";
import type { McpIdentity } from "../../src/services/mcp-identity.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { getEventBus } from "../../src/services/event-bus.js";
import { getAgentStatuses, resetAgentStatuses } from "../../src/services/mcp-tools/status.js";

const MockedMcpServer = vi.mocked(McpServer);

/** An agent that Adjutant started. */
function agent(agentId: string, sessionId = "session-1"): McpIdentity {
  return { sessionId, agentId, anonymous: false, attended: false };
}

/** Connect a session, as the SDK does once the client has introduced itself. */
async function open(session: McpIdentity) {
  await createSessionTransport(session);
  const transport = createdTransports[createdTransports.length - 1]!;
  transport.sessionId = session.sessionId;
  transport._onsessioninitialized!(session.sessionId);
  return transport;
}

/** Connect an agent that Adjutant started. */
const connect = (agentId: string, sessionId: string) => open(agent(agentId, sessionId));

/** Connect a session the user opened, whose name is made up. */
const connectAnonymously = (agentId: string, sessionId: string) =>
  open({ sessionId, agentId, anonymous: true, attended: true });

describe("MCP Server", () => {
  beforeEach(() => {
    resetMcpServer();
    // Set a default no-op tool registrar so createMcpServer() doesn't throw.
    // Tests that specifically test the "no registrar" behavior reset this.
    setToolRegistrar(vi.fn());
    sessionIdState.counter = 0;
    createdTransports.length = 0;
    vi.clearAllMocks();
  });

  describe("createMcpServer", () => {
    it("should throw when toolRegistrar is not set", () => {
      // adj-083 Bug 1: createMcpServer must refuse to create a server
      // without tools, preventing agents from connecting with zero tools.
      resetMcpServer(); // Clear the registrar set in beforeEach
      expect(() => createMcpServer(agent("raynor"))).toThrow(/tool registrar/i);
    });

    it("should create an MCP server instance when registrar is set", () => {
      setToolRegistrar(vi.fn());
      const server = createMcpServer(agent("raynor"));
      expect(server).toBeDefined();
      expect(server.connect).toBeDefined();
    });

    it("should introduce itself as adjutant and hand over the instructions for the session", () => {
      setToolRegistrar(vi.fn());
      createMcpServer(agent("raynor"));
      expect(MockedMcpServer).toHaveBeenCalledWith(
        expect.objectContaining({ name: "adjutant" }),
        expect.objectContaining({ instructions: expect.stringContaining("You are raynor.") }),
      );
    });

    it("should call toolRegistrar when set", () => {
      const registrar = vi.fn();
      setToolRegistrar(registrar);
      const server = createMcpServer(agent("raynor"));
      expect(registrar).toHaveBeenCalledWith(server);
    });
  });

  describe("createSessionTransport", () => {
    it("should create a transport and connect server to it", async () => {
      await createSessionTransport(agent("researcher"));

      expect(createdTransports).toHaveLength(1);
      expect(mockConnect).toHaveBeenCalledTimes(1);
    });

    it("should configure transport with sessionIdGenerator", async () => {
      await createSessionTransport(agent("researcher"));

      const { StreamableHTTPServerTransport } = await import(
        "@modelcontextprotocol/sdk/server/streamableHttp.js"
      );
      expect(StreamableHTTPServerTransport).toHaveBeenCalledWith(
        expect.objectContaining({
          sessionIdGenerator: expect.any(Function),
        }),
      );
    });

    it("should configure transport with onsessioninitialized callback", async () => {
      await createSessionTransport(agent("researcher"));

      const transport = createdTransports[0]!;
      expect(transport._onsessioninitialized).toBeTypeOf("function");
    });

    it("should configure transport with onsessionclosed callback", async () => {
      await createSessionTransport(agent("researcher"));

      const transport = createdTransports[0]!;
      expect(transport._onsessionclosed).toBeTypeOf("function");
    });

    it("should return transport and server", async () => {
      const result = await createSessionTransport(agent("researcher"));

      expect(result.transport).toBeDefined();
      expect(result.server).toBeDefined();
    });
  });

  describe("session lifecycle via onsessioninitialized", () => {
    it("should start with no connected agents", () => {
      expect(getConnectedAgents()).toHaveLength(0);
    });

    it("should track agent after onsessioninitialized fires", async () => {
      const transport = await connect("researcher", "session-abc");

      const agents = getConnectedAgents();
      expect(agents).toHaveLength(1);
      expect(agents[0]!.agentId).toBe("researcher");
      expect(agents[0]!.sessionId).toBe("session-abc");
    });

    it("should record connection timestamp", async () => {
      const before = new Date();
      const transport = await connect("researcher", "session-abc");
      const after = new Date();

      const agents = getConnectedAgents();
      expect(agents[0]!.connectedAt.getTime()).toBeGreaterThanOrEqual(before.getTime());
      expect(agents[0]!.connectedAt.getTime()).toBeLessThanOrEqual(after.getTime());
    });

    it("should emit mcp:agent_connected event", async () => {
      const bus = getEventBus();
      const transport = await connect("researcher", "session-abc");

      expect(bus.emit).toHaveBeenCalledWith(
        "mcp:agent_connected",
        expect.objectContaining({
          agentId: "researcher",
          sessionId: "session-abc",
        }),
      );
    });

    it("should track multiple agents independently", async () => {
      await connect("researcher", "session-1");
      await connect("builder", "session-2");

      const agents = getConnectedAgents();
      expect(agents).toHaveLength(2);
      const ids = agents.map((a) => a.agentId);
      expect(ids).toContain("researcher");
      expect(ids).toContain("builder");
    });
  });

  describe("session cleanup via onsessionclosed", () => {
    it("should remove agent when onsessionclosed fires", async () => {
      const transport = await connect("researcher", "session-abc");
      expect(getConnectedAgents()).toHaveLength(1);

      // Simulate DELETE request triggering onsessionclosed
      transport._onsessionclosed!("session-abc");

      expect(getConnectedAgents()).toHaveLength(0);
    });

    it("should emit mcp:agent_disconnected after the debounce window on session close (adj-vnl3r)", async () => {
      vi.useFakeTimers();
      try {
        const bus = getEventBus();
        const transport = await connect("researcher", "session-abc");
        vi.clearAllMocks();

        transport._onsessionclosed!("session-abc");

        // Debounced: nothing fires at close time…
        expect(bus.emit).not.toHaveBeenCalledWith(
          "mcp:agent_disconnected",
          expect.anything(),
        );

        // …but a real (non-reconnecting) disconnect still surfaces after the window.
        vi.advanceTimersByTime(DISCONNECT_DEBOUNCE_MS + 1);

        expect(bus.emit).toHaveBeenCalledWith(
          "mcp:agent_disconnected",
          expect.objectContaining({
            agentId: "researcher",
            sessionId: "session-abc",
          }),
        );
      } finally {
        vi.useRealTimers();
      }
    });

    it("should only remove the specified session", async () => {
      await connect("researcher", "session-1");
      await connect("builder", "session-2");

      createdTransports[0]!._onsessionclosed!("session-1");

      const agents = getConnectedAgents();
      expect(agents).toHaveLength(1);
      expect(agents[0]!.agentId).toBe("builder");
    });

    it("should handle onsessionclosed for unknown session gracefully", async () => {
      await createSessionTransport(agent("researcher"));
      const transport = createdTransports[0]!;
      expect(() => { transport._onsessionclosed!("nonexistent"); }).not.toThrow();
    });
  });

  describe("disconnectAgent (manual)", () => {
    it("should remove agent from connections", async () => {
      const transport = await connect("researcher", "session-abc");

      disconnectAgent("session-abc");
      expect(getConnectedAgents()).toHaveLength(0);
    });

    it("should emit mcp:agent_disconnected after the debounce window (adj-vnl3r)", async () => {
      vi.useFakeTimers();
      try {
        const bus = getEventBus();
        const transport = await connect("researcher", "session-abc");
        vi.clearAllMocks();

        disconnectAgent("session-abc");

        expect(bus.emit).not.toHaveBeenCalledWith(
          "mcp:agent_disconnected",
          expect.anything(),
        );

        vi.advanceTimersByTime(DISCONNECT_DEBOUNCE_MS + 1);

        expect(bus.emit).toHaveBeenCalledWith(
          "mcp:agent_disconnected",
          expect.objectContaining({
            agentId: "researcher",
            sessionId: "session-abc",
          }),
        );
      } finally {
        vi.useRealTimers();
      }
    });

    it("should handle disconnect of unknown session gracefully", () => {
      expect(() => { disconnectAgent("nonexistent"); }).not.toThrow();
    });
  });

  describe("getAgentBySession", () => {
    it("should return agentId for known session", async () => {
      const transport = await connect("researcher", "session-abc");

      expect(getAgentBySession("session-abc")).toBe("researcher");
    });

    it("should return undefined for unknown session", () => {
      expect(getAgentBySession("nonexistent")).toBeUndefined();
    });
  });

  describe("getTransportBySession", () => {
    it("should return transport for known session", async () => {
      const transport = await connect("researcher", "session-abc");

      expect(getTransportBySession("session-abc")).toBe(transport);
    });

    it("should return undefined for unknown session", () => {
      expect(getTransportBySession("nonexistent")).toBeUndefined();
    });
  });

  describe("transport onclose cleanup", () => {
    it("should set onclose handler on transport", async () => {
      await createSessionTransport(agent("researcher"));
      const transport = createdTransports[0]!;
      expect(transport.onclose).toBeTypeOf("function");
    });

    it("should disconnect agent when transport onclose fires", async () => {
      const transport = await connect("researcher", "session-abc");

      expect(getConnectedAgents()).toHaveLength(1);
      transport.onclose!();
      expect(getConnectedAgents()).toHaveLength(0);
    });

    it("should not throw if onclose fires after manual disconnect", async () => {
      const transport = await connect("researcher", "session-abc");

      disconnectAgent("session-abc");
      expect(() => { transport.onclose!(); }).not.toThrow();
    });
  });

  describe("recoverSession", () => {
    it("should set _initialized on inner WebStandard transport", async () => {
      const result = await recoverSession(agent("researcher", "stale-session"));

      expect(result).toBeDefined();
      const transport = createdTransports[0]!;
      expect(transport._webStandardTransport._initialized).toBe(true);
    });

    it("should set sessionId on inner WebStandard transport", async () => {
      await recoverSession(agent("researcher", "stale-session"));

      const transport = createdTransports[0]!;
      expect(transport._webStandardTransport.sessionId).toBe("stale-session");
    });

    it("should register connection in connections map", async () => {
      await recoverSession(agent("researcher", "stale-session"));

      expect(getAgentBySession("stale-session")).toBe("researcher");
      expect(getConnectedAgents()).toHaveLength(1);
    });

    it("should emit mcp:agent_connected event", async () => {
      const bus = getEventBus();
      await recoverSession(agent("researcher", "stale-session"));

      expect(bus.emit).toHaveBeenCalledWith(
        "mcp:agent_connected",
        expect.objectContaining({
          agentId: "researcher",
          sessionId: "stale-session",
        }),
      );
    });

    it("should return the transport on success", async () => {
      const result = await recoverSession(agent("researcher", "stale-session"));

      expect(result).toBeDefined();
      expect(result).toBe(createdTransports[0]);
    });

    it("should return undefined if createSessionTransport fails", async () => {
      // Make McpServer.connect throw
      mockConnect.mockRejectedValueOnce(new Error("connect failed"));

      const result = await recoverSession(agent("researcher", "stale-session"));

      expect(result).toBeUndefined();
    });

    it("should keep the session id the client already has", async () => {
      await recoverSession(agent("researcher", "reuse-me"));

      const { StreamableHTTPServerTransport } = await import(
        "@modelcontextprotocol/sdk/server/streamableHttp.js"
      );
      const callArgs = vi.mocked(StreamableHTTPServerTransport).mock
        .calls[0]?.[0] as { sessionIdGenerator?: () => string } | undefined;
      expect(callArgs?.sessionIdGenerator?.()).toBe("reuse-me");
    });
  });

  // adj-6iwin: MCP-server memory leak. Heap snapshot (live, 1.84GB process) showed
  // 323 McpServer created / 317 still alive, all retained by the module-level
  // `connections` Map (retainer chain: Global handles → Context[connections] → Map
  // → AgentConnection → .server → McpServer). Each agent reconnect mints a NEW
  // sessionId; ungraceful drops never fire onclose/onsessionclosed, so the prior
  // entry lingers forever with its ~37K-closure Ajv validator graph. Fix: when a
  // new session initializes for an agentId, evict that agent's prior session(s).
  describe("session supersession — connections leak prevention (adj-6iwin)", () => {
    it("should evict a prior session when the same agent reconnects with a new session", async () => {
      await connect("researcher", "session-1");
      expect(getConnectedAgents()).toHaveLength(1);

      await connect("researcher", "session-2");

      const agents = getConnectedAgents();
      expect(agents).toHaveLength(1);
      expect(agents[0]!.sessionId).toBe("session-2");
      expect(getAgentBySession("session-1")).toBeUndefined();
      expect(getAgentBySession("session-2")).toBe("researcher");
    });

    it("should close the superseded server to release its Ajv/closure graph", async () => {
      await connect("researcher", "session-1");
      mockClose.mockClear();

      await connect("researcher", "session-2");

      expect(mockClose).toHaveBeenCalled();
    });

    it("should not evict a different agent's session", async () => {
      await connect("researcher", "r1");
      await connect("builder", "b1");
      await connect("researcher", "r2");

      const ids = getConnectedAgents().map((a) => a.sessionId).sort();
      expect(ids).toEqual(["b1", "r2"]);
    });

    it("should keep connections bounded across many reconnects of one agent", async () => {
      for (let i = 0; i < 50; i++) {
        await connect("researcher", `s-${i}`);
      }
      expect(getConnectedAgents()).toHaveLength(1);
      expect(getConnectedAgents()[0]!.sessionId).toBe("s-49");
    });

    it("should NOT emit mcp:agent_disconnected for a superseded session (adj-vnl3r)", async () => {
      // Supersession happens at the exact moment the SAME agent establishes a
      // NEWER live session — the agent is by definition connected. Emitting
      // "disconnected" here told every consumer (dashboard timeline, coordinator
      // critical-wake classifier) that a healthy agent died on every reconnect.
      vi.useFakeTimers();
      try {
        const bus = getEventBus();
        await connect("researcher", "session-1");
        vi.clearAllMocks();

        await connect("researcher", "session-2");
        vi.advanceTimersByTime(DISCONNECT_DEBOUNCE_MS * 2);

        expect(bus.emit).not.toHaveBeenCalledWith(
          "mcp:agent_disconnected",
          expect.anything(),
        );
      } finally {
        vi.useRealTimers();
      }
    });

    // Regression: sessions without a name of their own once shared one, and pushed each other
    // out over and over (observed live: ~180 times a minute). Made-up names can match too.
    it("should NOT evict an anonymous session when another one happens to have its name", async () => {
      await connectAnonymously("bloomfolio-7f3a", "a1");
      await connectAnonymously("bloomfolio-7f3a", "a2");

      expect(getConnectedAgents().map((a) => a.sessionId)).toEqual(["a1", "a2"]);
    });

    // Regression: a client that returns with the session it had is alive, and so may be
    // the one that replaced it. When each return pushed out the other, two clients of one
    // agent reconnected every second for weeks (observed live: 900,000 times).
    it("should keep both sessions when a replaced client turns out to be alive", async () => {
      await connect("researcher", "window-1");
      await connect("researcher", "window-2");
      mockClose.mockClear();

      await recoverSession(agent("researcher", "window-1"));

      expect(getConnectedAgents().map((a) => a.sessionId).sort()).toEqual(["window-1", "window-2"]);
      expect(mockClose).not.toHaveBeenCalled();
    });

    it("should still clean up every older session when an agent connects afresh", async () => {
      await connect("researcher", "window-1");
      await connect("researcher", "window-2");
      await recoverSession(agent("researcher", "window-1"));

      await connect("researcher", "window-3");

      expect(getConnectedAgents().map((a) => a.sessionId)).toEqual(["window-3"]);
    });
  });

  describe("status of an agent with two sessions", () => {
    beforeEach(async () => {
      await recoverSession(agent("researcher", "window-1"));
      await recoverSession(agent("researcher", "window-2"));
      resetAgentStatuses();
      getAgentStatuses().set("researcher", {
        agentId: "researcher",
        status: "working",
        task: "Reading papers",
        updatedAt: new Date().toISOString(),
      });
    });

    it("should be kept when one of them disconnects", () => {
      disconnectAgent("window-1");

      expect(getAgentStatuses().get("researcher")?.status).toBe("working");
    });

    it("should be kept when one of them is closed by its client", () => {
      createdTransports[0]!._onsessionclosed!("window-1");

      expect(getAgentStatuses().get("researcher")?.status).toBe("working");
    });

    it("should be kept when one of them is reaped for being idle", () => {
      const [first] = getConnectedAgents();
      first!.lastActivityAt = new Date(Date.now() - 10_000);

      expect(reapStaleSessions(5_000)).toBe(1);

      expect(getAgentStatuses().get("researcher")?.status).toBe("working");
    });

    it("should be forgotten when the last one disconnects", () => {
      disconnectAgent("window-1");
      disconnectAgent("window-2");

      expect(getAgentStatuses().has("researcher")).toBe(false);
    });
  });

  // adj-6iwin backstop: idle/vanished sessions (anonymous ones, and
  // agents that drop without a clean DELETE) are reclaimed by the reaper.
  describe("idle session reaper (adj-6iwin backstop)", () => {
    it("should reap a session idle beyond the timeout", async () => {
      await connect("ghost", "g1");
      // 10s of simulated idle against a 1s timeout → reaped.
      const reaped = reapStaleSessions(1000, Date.now() + 10_000);
      expect(reaped).toBe(1);
      expect(getConnectedAgents()).toHaveLength(0);
      expect(getAgentBySession("g1")).toBeUndefined();
    });

    it("should NOT reap a fresh session within the timeout", async () => {
      await connect("active", "a1");
      const reaped = reapStaleSessions(60_000, Date.now());
      expect(reaped).toBe(0);
      expect(getConnectedAgents()).toHaveLength(1);
    });

    it("should close the reaped session's server to release its graph", async () => {
      await connect("ghost", "g1");
      mockClose.mockClear();
      reapStaleSessions(0, Date.now() + 1);
      expect(mockClose).toHaveBeenCalled();
    });

    it("should treat getTransportBySession as activity that defers reaping", async () => {
      await connect("busy", "b1");
      // Idle window opens; but a request resolves the session, refreshing activity.
      const t0 = getConnectedAgents()[0]!.lastActivityAt.getTime();
      getTransportBySession("b1");
      const t1 = getConnectedAgents()[0]!.lastActivityAt.getTime();
      expect(t1).toBeGreaterThanOrEqual(t0);
      // Reaping relative to the refreshed activity does not evict it.
      const reaped = reapStaleSessions(60_000, t1 + 1_000);
      expect(reaped).toBe(0);
    });

    it("should emit mcp:agent_disconnected for each reaped session after the debounce window", async () => {
      vi.useFakeTimers();
      try {
        const bus = getEventBus();
        await connect("ghost", "g1");
        vi.clearAllMocks();
        reapStaleSessions(0, Date.now() + 1);
        // Reaped-and-gone still surfaces — after the window, like every path.
        vi.advanceTimersByTime(DISCONNECT_DEBOUNCE_MS + 1);
        expect(bus.emit).toHaveBeenCalledWith(
          "mcp:agent_disconnected",
          expect.objectContaining({ agentId: "ghost", sessionId: "g1" }),
        );
      } finally {
        vi.useRealTimers();
      }
    });
  });

  // ==========================================================================
  // adj-vnl3r: agent_disconnected debounce.
  //
  // Every mcp:agent_disconnected wakes the coordinator as CRITICAL
  // (signal-aggregator). Backend restarts and client reconnects made every
  // transport close look like an agent death — hundreds of false-critical
  // wakes. Contract: a disconnect only surfaces if the agent does NOT
  // reconnect within DISCONNECT_DEBOUNCE_MS; a reconnect inside the window
  // cancels the pending event entirely. mcp:agent_connected stays immediate.
  // ==========================================================================
  describe("agent_disconnected debounce (adj-vnl3r)", () => {
    it("should suppress agent_disconnected entirely when the agent reconnects within the window", async () => {
      vi.useFakeTimers();
      try {
        const bus = getEventBus();
        await connect("phoenix", "p1");
        vi.clearAllMocks();

        disconnectAgent("p1");
        // Reconnect inside the window (e.g. after a backend restart or client
        // transport re-establishment).
        vi.advanceTimersByTime(1_000);
        await connect("phoenix", "p2");

        vi.advanceTimersByTime(DISCONNECT_DEBOUNCE_MS * 2);

        expect(bus.emit).not.toHaveBeenCalledWith(
          "mcp:agent_disconnected",
          expect.anything(),
        );
      } finally {
        vi.useRealTimers();
      }
    });

    it("should still emit mcp:agent_connected immediately on reconnect", async () => {
      vi.useFakeTimers();
      try {
        const bus = getEventBus();
        await connect("phoenix", "p1");
        disconnectAgent("p1");
        vi.clearAllMocks();

        await connect("phoenix", "p2");

        // No timer advance needed — presence recovery is instant.
        expect(bus.emit).toHaveBeenCalledWith(
          "mcp:agent_connected",
          expect.objectContaining({ agentId: "phoenix", sessionId: "p2" }),
        );
      } finally {
        vi.useRealTimers();
      }
    });

    it("should emit zero disconnect events across rapid close/reconnect churn cycles", async () => {
      vi.useFakeTimers();
      try {
        const bus = getEventBus();
        await connect("churny", "c0");
        vi.clearAllMocks();

        // Five churn cycles well inside the window each time — the restart storm.
        for (let i = 1; i <= 5; i++) {
          disconnectAgent(`c${i - 1}`);
          vi.advanceTimersByTime(500);
          await connect("churny", `c${i}`);
        }
        vi.advanceTimersByTime(DISCONNECT_DEBOUNCE_MS * 2);

        expect(bus.emit).not.toHaveBeenCalledWith(
          "mcp:agent_disconnected",
          expect.anything(),
        );
      } finally {
        vi.useRealTimers();
      }
    });

    it("should not suppress a different agent's pending disconnect on reconnect", async () => {
      vi.useFakeTimers();
      try {
        const bus = getEventBus();
        await connect("dying", "d1");
        await connect("healthy", "h1");
        vi.clearAllMocks();

        disconnectAgent("d1");
        // A DIFFERENT agent reconnecting must not cancel dying's pending event.
        disconnectAgent("h1");
        vi.advanceTimersByTime(1_000);
        await connect("healthy", "h2");

        vi.advanceTimersByTime(DISCONNECT_DEBOUNCE_MS + 1);

        expect(bus.emit).toHaveBeenCalledWith(
          "mcp:agent_disconnected",
          expect.objectContaining({ agentId: "dying", sessionId: "d1" }),
        );
        expect(bus.emit).not.toHaveBeenCalledWith(
          "mcp:agent_disconnected",
          expect.objectContaining({ agentId: "healthy" }),
        );
      } finally {
        vi.useRealTimers();
      }
    });

    it("should not emit when the agent still has another session", async () => {
      vi.useFakeTimers();
      try {
        const bus = getEventBus();
        await recoverSession(agent("researcher", "window-1"));
        await recoverSession(agent("researcher", "window-2"));
        vi.clearAllMocks();

        disconnectAgent("window-1");
        vi.advanceTimersByTime(DISCONNECT_DEBOUNCE_MS * 2);

        expect(bus.emit).not.toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
      }
    });

    it("should clear pending disconnect timers on resetMcpServer", async () => {
      vi.useFakeTimers();
      try {
        const bus = getEventBus();
        await connect("resetter", "r1");
        disconnectAgent("r1");
        vi.clearAllMocks();

        resetMcpServer();
        vi.advanceTimersByTime(DISCONNECT_DEBOUNCE_MS * 2);

        expect(bus.emit).not.toHaveBeenCalledWith(
          "mcp:agent_disconnected",
          expect.anything(),
        );
      } finally {
        vi.useRealTimers();
      }
    });
  });

  // Regression: when the user closed a session of their own, the coordinator was woken to
  // look into the death of an agent (observed live: 250 times a day).
  describe("anonymous sessions", () => {
    it("should be tracked without being announced when they come and go", async () => {
      vi.useFakeTimers();
      try {
        const bus = getEventBus();
        await connectAnonymously("bloomfolio-7f3a", "a1");
        expect(getAgentBySession("a1")).toBe("bloomfolio-7f3a");

        await recoverSession({ ...agent("bloomfolio-7f3a", "a1"), anonymous: true });
        disconnectAgent("a1");
        vi.advanceTimersByTime(DISCONNECT_DEBOUNCE_MS * 2);

        expect(getConnectedAgents()).toEqual([]);
        expect(bus.emit).not.toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
      }
    });

    it("should be told apart from agents", async () => {
      await connectAnonymously("bloomfolio-7f3a", "a1");
      await connect("raynor", "r1");

      expect(isAnonymousSession("a1")).toBe(true);
      expect(isAnonymousSession("r1")).toBe(false);
      expect(isAnonymousSession("gone")).toBe(false);
    });
  });
});
