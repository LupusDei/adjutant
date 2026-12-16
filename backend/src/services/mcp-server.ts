/**
 * MCP Server service for Adjutant.
 *
 * Provides the core MCP (Model Context Protocol) server that agents connect to
 * via Streamable HTTP transport. Tracks connected agents and emits lifecycle events.
 *
 * Each session gets its own McpServer instance because the MCP SDK's
 * Protocol class only supports a single transport at a time. Tools are
 * registered on each new instance via the toolRegistrar callback.
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { fileURLToPath } from "node:url";
import { logInfo, logWarn } from "../utils/index.js";
import { getEventBus } from "./event-bus.js";
import { projectContextAt, toProjectContext, type McpIdentity } from "./mcp-identity.js";
import { sessionInstructions } from "./mcp-instructions.js";
import { clearAgentStatus } from "./mcp-tools/status.js";
import type { ProjectContext } from "../types/index.js";
import { getProject } from "./projects-service.js";

// ============================================================================
// Types
// ============================================================================

export interface AgentConnection extends McpIdentity {
  server: McpServer;
  transport: StreamableHTTPServerTransport;
  connectedAt: Date;
  /** Last time a request resolved this session — drives idle-session reaping. */
  lastActivityAt: Date;
}

/** Callback to register tools on a new McpServer instance. */
export type ToolRegistrar = (server: McpServer) => void;

// ============================================================================
// State
// ============================================================================

const connections = new Map<string, AgentConnection>();
let toolRegistrar: ToolRegistrar | null = null;

/** Finds the name of the Claude session that runs in a Claude Code process. */
export type SessionLinker = (pid: number) => string | undefined;
let sessionLinker: SessionLinker | undefined;

/**
 * Tie connections to Claude sessions. A connection that reports its Claude Code process
 * (`X-Claude-Pid`) then goes by the name of the session that its hooks reported, so that the
 * session's chat, tasks and questions all carry one name.
 */
export function setSessionLinker(linker: SessionLinker | undefined): void {
  sessionLinker = linker;
}

/** The name a connection goes by: its Claude session's, once its hooks reported one. */
function agentIdOf(connection: McpIdentity): string {
  const linked = connection.claudePid !== undefined ? sessionLinker?.(connection.claudePid) : undefined;
  return linked ?? connection.agentId;
}

/**
 * A new connection, named after its Claude session. A session's hooks and its MCP connection
 * start at about the same time, so wait a moment for the hooks to report it.
 */
export async function linkToClaudeSession(session: McpIdentity, waitMs = 2000): Promise<McpIdentity> {
  const { claudePid } = session;
  if (claudePid === undefined || !sessionLinker) return session;
  const deadline = Date.now() + waitMs;
  for (;;) {
    const agentId = sessionLinker(claudePid);
    if (agentId !== undefined) return { ...session, agentId };
    if (Date.now() >= deadline) return session;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

/**
 * Evict (close + remove) any existing connections for `agentId` except
 * its new one.
 *
 * A freshly-initialized session supersedes the agent's prior ones. This is the
 * adj-6iwin leak fix: when an agent reconnects (a NEW sessionId is minted), an
 * ungraceful drop of the old session frequently never fires
 * `transport.onclose`/`onsessionclosed`, so the stale entry would otherwise
 * linger in `connections` forever — each one retaining a full per-connection
 * `McpServer` + its Ajv validator graph (~37K closures). A live heap snapshot
 * showed 323 servers created / 317 still retained by this Map. Superseding on
 * (re)connect keeps the Map bounded to the set of genuinely-distinct live
 * agents.
 *
 * Note: we intentionally do NOT clearAgentStatus here — the same agent is
 * reconnecting and the new session owns its status; clearing would briefly
 * blank a live agent's dashboard status mid-reconnect.
 *
 * If a superseded client was alive after all (two windows of one agent, or one
 * window with the server configured twice), it returns through recoverSession,
 * which evicts nobody. Both then stay connected.
 *
 * Anonymous sessions are exempt. Their name is made up and only four characters
 * tell two of them apart, so a chance match must not cost somebody the
 * connection. The reaper reclaims the ones that are gone.
 */
function evictSupersededConnections({ agentId, anonymous, sessionId }: McpIdentity): void {
  if (anonymous) {
    return;
  }
  for (const [sid, conn] of connections) {
    if (conn.agentId !== agentId || sid === sessionId) {
      continue;
    }
    connections.delete(sid);
    // Close the superseded server to release its tools + Ajv validator graph.
    conn.server.close().catch(() => {});
    logInfo("MCP superseded stale session", {
      agentId,
      supersededSessionId: sid,
      newSessionId: sessionId,
    });
    // adj-vnl3r: deliberately NO mcp:agent_disconnected here. Supersession
    // happens at the exact moment the SAME agent establishes a newer live
    // session — the agent is by definition connected. Emitting "disconnected"
    // told every consumer a healthy agent died on every reconnect.
  }
}

// ============================================================================
// agent_disconnected debounce (adj-vnl3r)
//
// Every mcp:agent_disconnected is classified CRITICAL by the coordinator's
// signal-aggregator and burns a wake. Backend restarts and routine client
// transport re-establishment made every close look like an agent death —
// hundreds of false-critical wakes per weekend. Contract: a disconnect only
// surfaces if the agent does NOT reconnect within DISCONNECT_DEBOUNCE_MS.
// ============================================================================

/**
 * How long a disconnect must persist before `mcp:agent_disconnected` is
 * emitted. A reconnect inside this window cancels the event entirely — the
 * churn (restart storms, transport re-establishment) never reaches consumers,
 * while a genuinely dead agent still surfaces one debounce-window later.
 */
export const DISCONNECT_DEBOUNCE_MS = 30_000;

/** Pending debounced disconnect timers, keyed by agentId. */
const pendingDisconnects = new Map<string, ReturnType<typeof setTimeout>>();

/** Whether the agent currently has ANY live tracked connection. */
function isAgentConnected(agentId: string): boolean {
  for (const conn of connections.values()) {
    if (agentIdOf(conn) === agentId) {
      return true;
    }
  }
  return false;
}

/** Forget what an agent was doing, unless another of its sessions is still connected. */
function clearStatusIfGone(agentId: string): void {
  if (!isAgentConnected(agentId)) {
    clearAgentStatus(agentId);
  }
}

/**
 * Schedule a debounced `mcp:agent_disconnected`. If the same agent reconnects
 * before the window elapses, {@link cancelPendingDisconnect} (called from the
 * connect path) suppresses the event. At fire time the agent's liveness is
 * re-checked as belt-and-braces, so a live agent is never reported dead even
 * if a cancel was missed. Timers are unref'd — they never hold the process
 * open, which also means a backend shutdown drops its own pending churn
 * instead of reporting the whole fleet dead on the way down.
 *
 * Only agents count. When the user closes a session of their own, nothing died,
 * yet every such event used to wake the coordinator.
 */
function scheduleAgentDisconnectedEvent({ agentId, anonymous, sessionId }: McpIdentity): void {
  if (anonymous) {
    return;
  }
  const existing = pendingDisconnects.get(agentId);
  if (existing !== undefined) {
    clearTimeout(existing);
  }
  const timer = setTimeout(() => {
    pendingDisconnects.delete(agentId);
    if (isAgentConnected(agentId)) {
      return; // reconnected — not a death, nothing to report
    }
    getEventBus().emit("mcp:agent_disconnected", { agentId, sessionId });
  }, DISCONNECT_DEBOUNCE_MS);
  timer.unref?.();
  pendingDisconnects.set(agentId, timer);
}

/** Cancel a pending debounced disconnect (the agent came back). */
function cancelPendingDisconnect(agentId: string): void {
  const timer = pendingDisconnects.get(agentId);
  if (timer !== undefined) {
    clearTimeout(timer);
    pendingDisconnects.delete(agentId);
  }
}

/** Clear all pending disconnect timers (shutdown/reset). */
function clearPendingDisconnects(): void {
  for (const timer of pendingDisconnects.values()) {
    clearTimeout(timer);
  }
  pendingDisconnects.clear();
}

/** Record activity on a session so the idle reaper won't evict a live one. */
function touchSession(sessionId: string): void {
  const conn = connections.get(sessionId);
  if (conn) {
    conn.lastActivityAt = new Date();
  }
}

/** Default idle window before a session is reclaimed by the reaper. */
const SESSION_IDLE_TIMEOUT_MS = 30 * 60 * 1000; // 30 min
/** How often the reaper sweeps. */
const SESSION_REAP_INTERVAL_MS = 5 * 60 * 1000; // 5 min
let sessionReaperTimer: ReturnType<typeof setInterval> | null = null;

/**
 * Evict connections idle longer than `maxIdleMs`. This is the adj-6iwin leak
 * backstop: supersession bounds NAMED-agent reconnects, but two cases slip past
 * it and would otherwise accumulate in `connections` forever, each retaining a
 * McpServer + Ajv graph:
 *   1. anonymous sessions, which are exempt from supersession, and
 *   2. agents that vanish without a clean DELETE and never reconnect.
 * A falsely-reaped live client simply reconnects on its next request (MCP spec:
 * a 404 on a stale session id triggers a fresh InitializeRequest). `now` is
 * injectable for deterministic tests.
 */
export function reapStaleSessions(
  maxIdleMs: number = SESSION_IDLE_TIMEOUT_MS,
  now: number = Date.now(),
): number {
  let reaped = 0;
  for (const [sid, conn] of connections) {
    if (now - conn.lastActivityAt.getTime() <= maxIdleMs) {
      continue;
    }
    connections.delete(sid);
    conn.server.close().catch(() => {});
    clearStatusIfGone(conn.agentId);
    reaped++;
    logInfo("MCP reaped idle session", {
      agentId: conn.agentId,
      sessionId: sid,
      idleMs: now - conn.lastActivityAt.getTime(),
    });
    scheduleAgentDisconnectedEvent(conn);
  }
  return reaped;
}

/** Start the periodic idle-session reaper (idempotent). */
export function startMcpSessionReaper(
  intervalMs: number = SESSION_REAP_INTERVAL_MS,
  maxIdleMs: number = SESSION_IDLE_TIMEOUT_MS,
): void {
  if (sessionReaperTimer) {
    return;
  }
  sessionReaperTimer = setInterval(() => {
    const reaped = reapStaleSessions(maxIdleMs);
    if (reaped > 0) {
      logInfo("MCP session reaper swept", { reaped });
    }
  }, intervalMs);
  // Don't keep the event loop alive solely for the reaper.
  sessionReaperTimer.unref?.();
}

/** Stop the reaper (used by tests / shutdown). */
export function stopMcpSessionReaper(): void {
  if (sessionReaperTimer) {
    clearInterval(sessionReaperTimer);
    sessionReaperTimer = null;
  }
}

// ============================================================================
// Server lifecycle
// ============================================================================

/**
 * Create the server for one session, with the tools registered and the instructions that fit it.
 */
export function createMcpServer(session: Pick<McpIdentity, "agentId" | "attended">): McpServer {
  if (!toolRegistrar) {
    throw new Error(
      "MCP tool registrar not set — cannot create server. " +
      "Ensure setToolRegistrar() is called before any agent can connect.",
    );
  }
  const server = new McpServer(
    { name: "adjutant", version: "0.2.2" },
    { instructions: sessionInstructions(session) },
  );
  toolRegistrar(server);
  return server;
}

/**
 * Set the tool registrar callback. Called once at startup after
 * all tool registration functions are ready. Each new connection
 * will use this to register tools on its dedicated McpServer.
 */
export function setToolRegistrar(registrar: ToolRegistrar): void {
  toolRegistrar = registrar;
  logInfo("MCP tool registrar set");
}

/**
 * Reset state (for testing).
 */
export function resetMcpServer(): void {
  connections.clear();
  toolRegistrar = null;
  stopMcpSessionReaper();
  clearPendingDisconnects();
  sessionLinker = undefined;
}

/**
 * Initialize the MCP server subsystem. Called at startup.
 * Tool registration is done via setToolRegistrar() in index.ts.
 */
export function initMcpServer(): void {
  logInfo("MCP server initialized (per-connection model)");
}

// ============================================================================
// Session transport factory
// ============================================================================

/** Start tracking a session that is ready for requests, and tell everyone that the agent is here. */
function trackConnection(
  session: McpIdentity,
  server: McpServer,
  transport: StreamableHTTPServerTransport,
): void {
  const now = new Date();
  connections.set(session.sessionId, {
    ...session,
    server,
    transport,
    connectedAt: now,
    lastActivityAt: now,
  });

  // adj-vnl3r: the agent is back — cancel any pending debounced
  // disconnect so routine reconnects never surface as deaths.
  cancelPendingDisconnect(session.agentId);

  if (!session.anonymous) {
    getEventBus().emit("mcp:agent_connected", {
      agentId: session.agentId,
      sessionId: session.sessionId,
    });
  }
}

/**
 * Create a new StreamableHTTPServerTransport + McpServer pair for a session.
 *
 * Returns the transport and server. The caller (route handler) should call
 * transport.handleRequest() with the initialization request.
 *
 * The session is tracked once the transport fires onsessioninitialized.
 */
export async function createSessionTransport(
  session: McpIdentity,
): Promise<{ transport: StreamableHTTPServerTransport; server: McpServer }> {
  const server = createMcpServer(session);
  const { agentId, projectContext } = session;

  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: () => session.sessionId,
    onsessioninitialized: (sessionId: string) => {
      // adj-6iwin: supersede this agent's prior (stale) sessions before tracking
      // the new one, so dropped-without-close sessions don't accumulate.
      evictSupersededConnections(session);
      trackConnection(session, server, transport);
      logInfo("MCP agent connected", { agentId, sessionId, projectId: projectContext?.projectId });
    },
    onsessionclosed: (sessionId: string) => {
      const connection = connections.get(sessionId);
      if (!connection) {
        return;
      }

      connections.delete(sessionId);
      connection.server.close().catch(() => {});
      clearStatusIfGone(connection.agentId);

      logInfo("MCP agent disconnected", {
        agentId: connection.agentId,
        sessionId,
      });
      scheduleAgentDisconnectedEvent(connection);
    },
  });

  // Clean up on transport close (e.g., network drop)
  transport.onclose = () => {
    if (transport.sessionId) {
      disconnectAgent(transport.sessionId);
    }
  };

  // Cast required: SDK's StreamableHTTPServerTransport declares onclose as
  // optional property, but exactOptionalPropertyTypes makes the types
  // incompatible with the Transport interface's optional onclose.
  await server.connect(transport as unknown as Transport);

  return { transport, server };
}

// ============================================================================
// Connection tracking
// ============================================================================

/**
 * Disconnect an agent by session ID.
 */
export function disconnectAgent(sessionId: string): void {
  const connection = connections.get(sessionId);
  if (!connection) {
    logWarn("MCP disconnect for unknown session", { sessionId });
    return;
  }

  connections.delete(sessionId);

  // Close the per-connection server to release resources
  connection.server.close().catch(() => {});

  // Clean up stale status data so disconnected agents
  // don't appear as working/blocked in /api/agents listings
  clearStatusIfGone(connection.agentId);

  logInfo("MCP agent disconnected", {
    agentId: connection.agentId,
    sessionId,
  });

  scheduleAgentDisconnectedEvent(connection);
}

/**
 * Get all currently connected agents.
 */
export function getConnectedAgents(): AgentConnection[] {
  return Array.from(connections.values(), (connection) => {
    const agentId = agentIdOf(connection);
    return agentId === connection.agentId ? connection : { ...connection, agentId };
  });
}

/**
 * Get the agent ID associated with an MCP session.
 * Used by MCP tool handlers to resolve who is calling the tool.
 */
export function getAgentBySession(sessionId: string): string | undefined {
  touchSession(sessionId);
  const connection = connections.get(sessionId);
  return connection ? agentIdOf(connection) : undefined;
}

/** Whether a connection belongs to a Claude session that its hooks reported. */
export function isLinkedToClaudeSession(connection: McpIdentity): boolean {
  return connection.claudePid !== undefined && sessionLinker?.(connection.claudePid) !== undefined;
}

/** Whether a session brought no name of its own (see `McpIdentity.anonymous`). */
export function isAnonymousSession(sessionId: string): boolean {
  return connections.get(sessionId)?.anonymous ?? false;
}

/**
 * Get the project context associated with an MCP session.
 * Used by MCP tool handlers to scope their work to the agent's project.
 * Returns undefined when the session is not tied to a registered project.
 */
export function getProjectContextBySession(
  sessionId: string,
): ProjectContext | undefined {
  return connections.get(sessionId)?.projectContext;
}

/**
 * Get the project context for an agent by agent ID.
 * Searches all active connections for a matching agentId.
 * Returns undefined if agent is not connected or has no project context.
 */
export function getProjectContextByAgent(
  agentId: string,
): ProjectContext | undefined {
  for (const conn of connections.values()) {
    if (agentIdOf(conn) === agentId && conn.projectContext) {
      return conn.projectContext;
    }
  }
  return undefined;
}

/**
 * Resolve project context for an MCP tool call (adj-146).
 * If explicit projectId is provided, resolves that project.
 * Falls back to session project context when omitted.
 */
export function resolveToolProjectContext(
  explicitProjectId: string | undefined,
  sessionId: string | undefined,
): ProjectContext | undefined {
  if (explicitProjectId) {
    const result = getProject(explicitProjectId);
    return result.success && result.data ? toProjectContext(result.data) : undefined;
  }
  if (sessionId) return getProjectContextBySession(sessionId);
  return undefined;
}

/**
 * Ask a client which folder it works in when it didn't say so on connecting, as with a
 * `.mcp.json` from an older version, and remember the project that folder belongs to.
 *
 * Call it once the client's stream is open, because that's how the question reaches it.
 */
export async function askForProject(sessionId: string): Promise<void> {
  const connection = connections.get(sessionId);
  if (!connection || connection.projectContext) return;

  try {
    const { roots } = await connection.server.server.listRoots();
    connection.projectContext = roots
      .map(({ uri }) => projectContextAt(fileURLToPath(uri)))
      .find((project) => project !== undefined);
  } catch {
    // Not every client can tell. The tools then ask for a projectId.
  }
}

/**
 * Get a transport by session ID (for routing requests).
 */
export function getTransportBySession(
  sessionId: string,
): StreamableHTTPServerTransport | undefined {
  touchSession(sessionId);
  return connections.get(sessionId)?.transport;
}

// ============================================================================
// Session recovery
// ============================================================================

/**
 * Inner transport type — the Node.js StreamableHTTPServerTransport wraps
 * a WebStandardStreamableHTTPServerTransport which holds the actual
 * _initialized flag and sessionId. We need to set these directly because
 * the mock handshake approach fails: @hono/node-server's request converter
 * requires full Node.js HTTP objects (rawHeaders, host header, event
 * emitters, streams) that are impractical to mock correctly.
 */
interface WebStandardTransportInternals {
  _initialized: boolean;
  sessionId: string | undefined;
}

interface TransportWithInternals {
  _webStandardTransport: WebStandardTransportInternals;
}

/**
 * Recover a stale session by creating a new transport with the same session ID.
 *
 * When a client sends a request with a session ID that no longer exists
 * (e.g., after server restart), this creates a fresh transport+server pair,
 * directly initializes the transport's internal state, and registers the
 * connection so subsequent requests route normally.
 *
 * The agent's other sessions stay. Only a live client asks for its old session
 * back, and the session that replaced it may well be alive too: evicting it here
 * made two clients of one agent push each other out every second, endlessly.
 *
 * Returns the recovered transport, or undefined if recovery fails.
 */
export async function recoverSession(
  session: McpIdentity,
): Promise<StreamableHTTPServerTransport | undefined> {
  const { sessionId, agentId, projectContext } = session;
  try {
    const { transport, server } = await createSessionTransport(session);

    // Directly initialize the inner WebStandard transport.
    // The sessionIdGenerator only fires during handlePostRequest, which we skip.
    // Cast safe: StreamableHTTPServerTransport always wraps a
    // WebStandardStreamableHTTPServerTransport (see SDK source).
    const inner = (transport as unknown as TransportWithInternals)
      ._webStandardTransport;
    inner._initialized = true;
    inner.sessionId = sessionId;

    // onsessioninitialized won't fire without handleRequest either.
    trackConnection(session, server, transport);

    logInfo("MCP session recovered", { agentId, sessionId, projectId: projectContext?.projectId });
    return transport;
  } catch (err) {
    logWarn("MCP session recovery failed", {
      sessionId,
      agentId,
      error: String(err),
    });
    return undefined;
  }
}
