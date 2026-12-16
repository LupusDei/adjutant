/**
 * WebSocket server for Adjutant real-time chat.
 *
 * Provides /ws/chat endpoint with:
 * - Auth handshake (API key in message, not URL)
 * - Message routing to agents via transport layer
 * - Sequence numbering for gap recovery
 * - Replay buffer (last 1000 messages or 1 hour)
 * - Ping/pong keepalive (30s interval)
 * - Rate limiting (60 msgs/min, 30 typing events/min)
 */

import { WebSocketServer, WebSocket } from "ws";
import type { IncomingMessage, Server as HttpServer } from "http";
import { randomUUID } from "crypto";
import { getEventBus } from "./event-bus.js";
import { hasApiKeys, validateApiKey } from "./api-key-service.js";
import { hasValidKey, isFromAnotherDevice } from "./access.js";
import { logInfo, logWarn } from "../utils/index.js";
import type { MessageStore } from "./message-store.js";
import type { PublicMessageAttachment } from "./attachment-store.js";
import type { Task } from "../types/tasks.js";
import { dmConversationId, type ConversationStore } from "./conversation-store.js";
// adj-zm2fh: static import replaces 7 hot-path dynamic `import("./session-bridge.js")`
// calls. Each dynamic import allocated a Promise + .then/.catch closures + V8 Context
// per invocation; on per-keystroke handlers (session_input) this was a major source
// of the closure-pressure leak. ESM handles the transitive cycle (ws-server →
// session-bridge → mcp-tools/status → ws-server) because the cycle is on function
// CALL, not module-init constants — wsBroadcast is invoked lazily.
import { getSessionBridge } from "./session-bridge.js";

// ============================================================================
// Types
// ============================================================================

/** Client → Server message types */
interface WsClientMessage {
  type: "auth" | "auth_response" | "message" | "typing" | "stream_request" | "stream_cancel" | "ack" | "sync"
    | "subscribe" | "unsubscribe"
    | "session_connect" | "session_disconnect" | "session_input" | "session_interrupt" | "session_permission_response";
  id?: string;
  to?: string;
  /** Authenticated member identity (defaults to "user" for the dashboard operator). */
  identity?: string;
  /** Conversation id for subscribe/unsubscribe (room-scoped fan-out). */
  conversationId?: string;
  body?: string;
  subject?: string;
  replyTo?: string;
  metadata?: Record<string, unknown>;
  state?: "started" | "stopped";
  streamId?: string;
  streamTokens?: boolean;
  messageId?: string;
  seq?: number;
  apiKey?: string;
  lastSeqSeen?: number;
  // Session v2 fields
  sessionId?: string;
  text?: string;
  approved?: boolean;
  replay?: boolean;
}

/** Server → Client message types */
export interface WsServerMessage {
  type: "auth_challenge" | "connected" | "message" | "chat_message" | "stream_token" | "stream_end" | "typing" | "delivered" | "error" | "sync_response" | "pong"
    | "session_connected" | "session_disconnected" | "session_output" | "session_raw" | "session_status"
    | "timeline_event"
    // adj-bgpup — agent status changes, so the dashboard needs only ONE
    // long-lived stream per tab.
    | "agent_status"
    // adj-181.3.5 — agent question triage real-time events
    | "question:new" | "question:answered" | "question:dismissed"
    // Task tracker: created/updated carry the full `task`, deleted carries `taskIds`.
    | "task:created" | "task:updated" | "task:deleted";
  id?: string | undefined;
  clientId?: string | undefined;
  seq?: number | undefined;
  from?: string | undefined;
  to?: string | undefined;
  body?: string | undefined;
  timestamp?: string | undefined;
  threadId?: string | undefined;
  /**
   * Conversation/channel id. Used for room-scoped channel fan-out (adj-164.4)
   * AND so clients can scope real-time DM delivery to the open conversation
   * (adj-164.2 — the WS-side half of the bleed fix).
   */
  conversationId?: string | undefined;
  replyTo?: string | undefined;
  metadata?: Record<string, unknown> | undefined;
  /**
   * PUBLIC image attachments on a `chat_message` (adj-203). The client-safe DTO
   * only — NO absolute storagePath (adj-203.2.5.1). Present when the Commander
   * sends a message with linked screenshots; web + iOS render them inline.
   */
  attachments?: PublicMessageAttachment[] | undefined;
  streamId?: string | undefined;
  token?: string | undefined;
  done?: boolean | undefined;
  messageId?: string | undefined;
  state?: string | undefined;
  code?: string | undefined;
  message?: string | undefined;
  relatedId?: string | undefined;
  sessionId?: string | undefined;
  lastSeq?: number | undefined;
  serverTime?: string | undefined;
  missed?: WsServerMessage[] | undefined;
  // Session v2 fields
  output?: string | undefined;
  buffer?: string[] | undefined;
  status?: string | undefined;
  name?: string | undefined;
  events?: unknown[] | undefined;
  // Timeline event fields
  eventType?: string | undefined;
  agentId?: string | undefined;
  action?: string | undefined;
  detail?: Record<string, unknown> | null | undefined;
  taskId?: string | null | undefined;
  createdAt?: string | undefined;
  // adj-181.3.5 — question triage event fields
  questionId?: string | undefined;
  urgency?: string | undefined;
  answeredBy?: string | null | undefined;
  answerBody?: string | null | undefined;
  chosenOption?: string | null | undefined;
  answeredAt?: string | null | undefined;
  projectId?: string | undefined;
  category?: string | null | undefined;
  updatedAt?: string | undefined;
  // Task tracker event fields
  task?: Task | undefined;
  taskIds?: string[] | undefined;
}

/**
 * The dashboard operator's member identity (matches USER_MEMBER_ID across the
 * REST/store layers). The operator is the system owner: every REST read surface
 * already serves them any conversation's history without a membership check, so
 * the channel fan-out/replay gates below exempt this identity too (adj-egziw) —
 * membership-gating only the LIVE path made agent-created channels silently
 * stale on open operator clients while pull-to-refresh worked.
 */
const OPERATOR_IDENTITY = "user";

interface WsClient {
  ws: WebSocket;
  sessionId: string;
  authenticated: boolean;
  /**
   * Whether the connection was opened on this computer, or by another device that showed a valid
   * key when it did. Then the key in the first message doesn't matter.
   */
  isTrusted: boolean;
  /** Whether Tailscale or the gate passed the connection on for another device. */
  isFromElsewhere: boolean;
  /**
   * Authenticated member identity used for room-scoped fan-out. The dashboard
   * operator is "user"; this is the id matched against conversation membership.
   */
  identity: string;
  /**
   * Conversations this client is actively subscribed to. Room-scoped broadcasts
   * (`wsBroadcastToConversation`) deliver only to clients subscribed here AND
   * whose `identity` is a member of the conversation (operator exempt — see
   * {@link OPERATOR_IDENTITY}).
   */
  subscriptions: Set<string>;
  lastSeqSeen: number;
  /** Rate limiting: message timestamps */
  messageTimestamps: number[];
  /** Rate limiting: typing timestamps */
  typingTimestamps: number[];
  /**
   * Liveness flag for the ping/pong sweep (adj-bgpup). Set true on every pong;
   * cleared each sweep. A client still false at the next sweep answered no
   * ping for a full interval — its socket is half-open (typical behind a
   * tunnel, where the peer vanishes without a FIN) and is terminated.
   */
  isAlive: boolean;
  /** Session bridge output listener for cleanup on disconnect */
  outputHandler?: (sid: string, line: string, events: unknown[]) => void;
}

interface ReplayEntry {
  message: WsServerMessage;
  timestamp: number;
}

// ============================================================================
// Constants
// ============================================================================

const PING_INTERVAL_MS = 30_000;
const AUTH_TIMEOUT_MS = 10_000;
const MAX_REPLAY_BUFFER = 1000;
const REPLAY_TTL_MS = 60 * 60 * 1000; // 1 hour
const RATE_LIMIT_MESSAGES = 60;  // per minute
const RATE_LIMIT_TYPING = 30;    // per minute
const RATE_WINDOW_MS = 60_000;

// ============================================================================
// Server State
// ============================================================================

let wss: WebSocketServer | null = null;
let messageStore: MessageStore | null = null;
let conversationStore: ConversationStore | null = null;
const clients = new Map<string, WsClient>();
const replayBuffer: ReplayEntry[] = [];
let globalSeq = 0;
/**
 * Single server-wide liveness sweep (adj-bgpup). One timer for all clients
 * rather than one per client: per-client timers could outlive their socket
 * and kept pinging connections nobody was reading.
 */
let livenessTimer: ReturnType<typeof setInterval> | null = null;

// ============================================================================
// Helpers
// ============================================================================

function nextSeq(): number {
  return ++globalSeq;
}

/**
 * Ping every client and reap the ones that didn't answer the previous ping
 * (adj-bgpup).
 *
 * A browser tab that goes away cleanly sends a close frame, but a connection
 * dropped behind a tunnel or a suspended laptop leaves the socket half-open:
 * the server keeps a live `WebSocket` object, holds a slot at the tunnel edge
 * and in the client map, and never hears about it. Pinging without checking
 * for the pong (the old behaviour) detects nothing. This sweep does.
 */
function sweepLiveness(): void {
  for (const [sessionId, client] of clients) {
    if (!client.isAlive) {
      logInfo("ws client reaped (no pong)", { sessionId });
      clients.delete(sessionId);
      try {
        client.ws.terminate();
      } catch {
        // Socket already gone — nothing to terminate.
      }
      continue;
    }
    client.isAlive = false;
    try {
      if (client.ws.readyState === WebSocket.OPEN) client.ws.ping();
    } catch {
      // Write failed — the next sweep reaps it.
    }
  }
  if (clients.size === 0) stopLivenessSweep();
}

/** Start the liveness sweep if it isn't already running. */
function startLivenessSweep(): void {
  if (livenessTimer) return;
  livenessTimer = setInterval(sweepLiveness, PING_INTERVAL_MS);
  // Never hold the process open just to ping clients.
  livenessTimer.unref?.();
}

/** Stop the liveness sweep (no clients left, or server shutting down). */
function stopLivenessSweep(): void {
  if (!livenessTimer) return;
  clearInterval(livenessTimer);
  livenessTimer = null;
}

function send(client: WsClient, msg: WsServerMessage): void {
  if (client.ws.readyState === WebSocket.OPEN) {
    client.ws.send(JSON.stringify(msg));
  }
}

function broadcast(msg: WsServerMessage): void {
  for (const client of clients.values()) {
    if (client.authenticated) {
      send(client, msg);
    }
  }
}

function addToReplay(msg: WsServerMessage): void {
  replayBuffer.push({ message: msg, timestamp: Date.now() });
  // Trim by size
  while (replayBuffer.length > MAX_REPLAY_BUFFER) {
    replayBuffer.shift();
  }
  // Trim by age
  const cutoff = Date.now() - REPLAY_TTL_MS;
  while (replayBuffer.length > 0 && replayBuffer[0]!.timestamp < cutoff) {
    replayBuffer.shift();
  }
}

function isRateLimited(timestamps: number[], limit: number): boolean {
  const now = Date.now();
  // Clean old entries
  while (timestamps.length > 0 && timestamps[0]! < now - RATE_WINDOW_MS) {
    timestamps.shift();
  }
  return timestamps.length >= limit;
}

// ============================================================================
// Message Handlers
// ============================================================================

function handleAuth(client: WsClient, msg: WsClientMessage): void {
  // Capture the authenticated identity used for room-scoped fan-out. The
  // dashboard operator authenticates as "user" (the default); a client may
  // declare an alternate member identity here.
  if (msg.identity) {
    client.identity = msg.identity;
  }

  // Another device never comes in without a key, also while there is none at all.
  if (client.isTrusted || (!hasApiKeys() && !client.isFromElsewhere)) {
    client.authenticated = true;
    send(client, {
      type: "connected",
      sessionId: client.sessionId,
      lastSeq: globalSeq,
      serverTime: new Date().toISOString(),
    });
    logInfo("ws client authenticated", { sessionId: client.sessionId, trusted: client.isTrusted });
    return;
  }

  if (!msg.apiKey) {
    send(client, { type: "error", code: "auth_failed", message: "Missing apiKey" });
    client.ws.close(4001, "Authentication failed");
    return;
  }

  if (!validateApiKey(msg.apiKey)) {
    send(client, { type: "error", code: "auth_failed", message: "Invalid API key" });
    client.ws.close(4001, "Authentication failed");
    return;
  }

  client.authenticated = true;
  send(client, {
    type: "connected",
    sessionId: client.sessionId,
    lastSeq: globalSeq,
    serverTime: new Date().toISOString(),
  });

  logInfo("ws client authenticated", { sessionId: client.sessionId });
}

function handleMessage(client: WsClient, msg: WsClientMessage): void {
  if (isRateLimited(client.messageTimestamps, RATE_LIMIT_MESSAGES)) {
    send(client, {
      type: "error",
      code: "rate_limited",
      message: "Message rate limit exceeded (60/min)",
      relatedId: msg.id,
    });
    return;
  }
  client.messageTimestamps.push(Date.now());

  if (!messageStore) {
    logWarn("ws handleMessage: no message store configured, dropping message");
    send(client, {
      type: "error",
      code: "server_error",
      message: "Message store not available",
      relatedId: msg.id,
    });
    return;
  }

  // Persist to SQLite via message store
  const recipient = msg.to ?? "mayor/";
  // adj-164.2: tag the user send with the deterministic DM conversation id so
  // conversation-scoped reads/delivery work for messages sent over the socket.
  const conversationId = dmConversationId("user", recipient);
  const message = messageStore.insertMessage({
    agentId: "user",
    recipient,
    role: "user",
    body: msg.body ?? "",
    conversationId,
  });

  // Send delivery confirmation to sender
  send(client, {
    type: "delivered",
    messageId: message.id,
    clientId: msg.id,
    timestamp: message.createdAt,
  });

  // Broadcast persisted chat_message to all authenticated clients
  wsBroadcast({
    type: "chat_message",
    id: message.id,
    from: "user",
    to: recipient,
    body: message.body,
    timestamp: message.createdAt,
    conversationId: message.conversationId ?? undefined,
  });

  // Deliver to agent's tmux pane if they have an active session
  // adj-zm2fh: was dynamic import; now static. Bridge lookup is sync.
  try {
    const bridge = getSessionBridge();
    const sessions = bridge.registry.findByName(recipient);
    for (const session of sessions) {
      if (session.status !== "offline") {
        logInfo("Delivering WS message to agent tmux pane", { to: recipient, sessionId: session.id });
        bridge.sendInput(session.id, msg.body ?? "").catch(() => {});
      }
    }
  } catch (err) {
    logWarn("Failed to route WS message to session bridge", { error: String(err) });
  }
}

function handleTyping(client: WsClient, msg: WsClientMessage): void {
  if (isRateLimited(client.typingTimestamps, RATE_LIMIT_TYPING)) {
    return; // Silently drop excess typing events
  }
  client.typingTimestamps.push(Date.now());

  // Broadcast typing indicator to other clients
  for (const [, other] of clients) {
    if (other.sessionId !== client.sessionId && other.authenticated) {
      send(other, {
        type: "typing",
        from: "overseer",
        state: msg.state ?? "started",
      });
    }
  }
}

function handleSync(client: WsClient, msg: WsClientMessage): void {
  const lastSeen = msg.lastSeqSeen ?? 0;
  const missed = replayBuffer
    .filter((entry) => (entry.message.seq ?? 0) > lastSeen)
    // adj-2jy4u (P1 SECURITY): the replay buffer is global, but channel posts
    // sit in it alongside unrestricted broadcasts. Sync must re-apply the same
    // membership authorization boundary as live room-scoped fan-out, otherwise a
    // non-member can read channel bodies simply by issuing a `sync`. A buffered
    // message that carries a `conversationId` is only replayed when the
    // requesting client's identity is a member of that conversation; fail closed.
    .filter((entry) => clientMayReceive(client, entry.message))
    .map((entry) => entry.message);

  send(client, {
    type: "sync_response",
    missed,
  });

  logInfo("ws sync", { sessionId: client.sessionId, lastSeen, missedCount: missed.length });
}

/**
 * Authorization check for replaying a buffered message to a client (adj-2jy4u).
 *
 * The replay buffer is global and mixes three kinds of messages:
 *  1. No `conversationId` — DM broadcasts (legacy), status, typing, etc.
 *     Unrestricted; replay to any authenticated client.
 *  2. DM conversations — also unrestricted at the transport level. DMs are
 *     intentionally broadcast to ALL authenticated clients (`wsBroadcast`); the
 *     dashboard scopes them to the open conversation client-side (adj-164.2).
 *     Gating DM replay on membership would silently drop legitimate DM history.
 *  3. Channel conversations — the authorization boundary. A channel post may
 *     ONLY replay to a member of that channel. This is the leak adj-2jy4u
 *     closes: a non-member previously recovered channel bodies via `sync`.
 *
 * Only channel-kind conversations are membership-gated. If a conversation can't
 * be classified as a channel (DM, or not store-resolvable) we do NOT restrict —
 * that preserves DM replay and never drops legit history. The channel leak stays
 * closed because channels are always store-resolvable in production; a storeless
 * deployment carries only DM traffic, so failing OPEN there cannot leak a channel.
 */
function clientMayReceive(client: WsClient, msg: WsServerMessage): boolean {
  const conversationId = msg.conversationId;
  if (conversationId === undefined) return true; // unrestricted (no conversation)

  // Without a store we cannot classify the conversation. DMs (the only
  // conversation-scoped traffic in a storeless deploy) must still replay.
  if (!conversationStore) return true;

  const conversation = conversationStore.getConversation(conversationId);

  // Only channels are membership-gated; DMs and unresolved ids replay freely.
  if (conversation?.kind !== "channel") return true;

  // adj-egziw: the operator oversees every channel — REST already serves them
  // full history, so gating replay only desynced reconnecting operator clients.
  if (client.identity === OPERATOR_IDENTITY) return true;

  return conversationStore
    .getMembers(conversationId)
    .some((m) => m.memberId === client.identity);
}

function handleAck(client: WsClient, msg: WsClientMessage): void {
  if (msg.seq !== undefined) {
    client.lastSeqSeen = msg.seq;
  }
}

/** Add a conversation to the client's room subscriptions (room-scoped fan-out). */
function handleSubscribe(client: WsClient, msg: WsClientMessage): void {
  if (!msg.conversationId) return; // silently ignore malformed subscribe
  client.subscriptions.add(msg.conversationId);
  logInfo("ws subscribe", { sessionId: client.sessionId, conversationId: msg.conversationId });
}

/** Remove a conversation from the client's room subscriptions. */
function handleUnsubscribe(client: WsClient, msg: WsClientMessage): void {
  if (!msg.conversationId) return;
  client.subscriptions.delete(msg.conversationId);
  logInfo("ws unsubscribe", { sessionId: client.sessionId, conversationId: msg.conversationId });
}

// ============================================================================
// Session v2 Handlers
// ============================================================================

async function handleSessionConnect(client: WsClient, msg: WsClientMessage): Promise<void> {
  const { sessionId, replay } = msg;
  logInfo("handleSessionConnect", { sessionId, replay, clientId: client.sessionId });
  if (!sessionId) {
    send(client, { type: "error", code: "missing_session_id", message: "sessionId required" });
    return;
  }

  try {
    const bridge = getSessionBridge();
    logInfo("session_connect: calling connectClient", { sessionId, sessions: bridge.listSessions().map(s => s.id) });
    const result = await bridge.connectClient(sessionId, client.sessionId, replay ?? false);
    logInfo("session_connect: connectClient result", { sessionId, success: result.success, error: result.error });

    if (result.success) {
      send(client, {
        type: "session_connected",
        sessionId,
        buffer: result.buffer,
      });

      // Set up output forwarding for this client
      const handler = (sid: string, line: string, events: unknown[]) => {
        if (sid === sessionId && client.authenticated) {
          // Structured events for chat view — filter out internal-only event types
          // (cost_update is consumed by cost-tracker, not user-facing output)
          const clientEvents = events.filter(
            (e) => (e as Record<string, unknown>)['type'] !== "cost_update"
          );
          if (clientEvents.length > 0) {
            logInfo("ws sending session_output", { sessionId: sid, eventCount: clientEvents.length, types: clientEvents.map((e) => (e as Record<string, unknown>)['type']) });
            send(client, {
              type: "session_output",
              sessionId: sid,
              events: clientEvents,
            });
          }
          // Raw line for terminal view
          send(client, {
            type: "session_raw",
            sessionId: sid,
            output: line,
          });
        }
      };
      bridge.connector.onOutput(handler);
      client.outputHandler = handler;
    } else {
      send(client, {
        type: "error",
        code: "session_connect_failed",
        message: result.error ?? "Failed to connect to session",
        sessionId,
      });
    }
  } catch (err) {
    send(client, {
      type: "error",
      code: "session_error",
      message: String(err),
      sessionId,
    });
  }
}

async function handleSessionDisconnect(client: WsClient, msg: WsClientMessage): Promise<void> {
  const { sessionId } = msg;
  if (!sessionId) {
    send(client, { type: "error", code: "missing_session_id", message: "sessionId required" });
    return;
  }

  try {
    const bridge = getSessionBridge();
    await bridge.disconnectClient(sessionId, client.sessionId);
    send(client, { type: "session_disconnected", sessionId });
  } catch (err) {
    send(client, {
      type: "error",
      code: "session_error",
      message: String(err),
      sessionId,
    });
  }
}

async function handleSessionInput(client: WsClient, msg: WsClientMessage): Promise<void> {
  const { sessionId, text } = msg;
  if (!sessionId || text === undefined) {
    send(client, { type: "error", code: "missing_params", message: "sessionId and text required" });
    return;
  }

  try {
    const bridge = getSessionBridge();
    const sent = await bridge.sendInput(sessionId, text);
    if (!sent) {
      send(client, {
        type: "error",
        code: "input_failed",
        message: "Failed to send input to session",
        sessionId,
      });
    }
  } catch (err) {
    send(client, {
      type: "error",
      code: "session_error",
      message: String(err),
      sessionId,
    });
  }
}

async function handleSessionInterrupt(client: WsClient, msg: WsClientMessage): Promise<void> {
  const { sessionId } = msg;
  if (!sessionId) {
    send(client, { type: "error", code: "missing_session_id", message: "sessionId required" });
    return;
  }

  try {
    const bridge = getSessionBridge();
    const sent = await bridge.sendInterrupt(sessionId);
    if (!sent) {
      send(client, {
        type: "error",
        code: "interrupt_failed",
        message: "Failed to send interrupt to session",
        sessionId,
      });
    }
  } catch (err) {
    send(client, {
      type: "error",
      code: "session_error",
      message: String(err),
      sessionId,
    });
  }
}

async function handleSessionPermissionResponse(client: WsClient, msg: WsClientMessage): Promise<void> {
  const { sessionId, approved } = msg;
  if (!sessionId || approved === undefined) {
    send(client, { type: "error", code: "missing_params", message: "sessionId and approved required" });
    return;
  }

  try {
    const bridge = getSessionBridge();
    const sent = await bridge.sendPermissionResponse(sessionId, approved);
    if (!sent) {
      send(client, {
        type: "error",
        code: "permission_response_failed",
        message: "Failed to send permission response to session",
        sessionId,
      });
    }
  } catch (err) {
    send(client, {
      type: "error",
      code: "session_error",
      message: String(err),
      sessionId,
    });
  }
}

// ============================================================================
// Server Setup
// ============================================================================

/**
 * Initialize the WebSocket server on the existing HTTP server.
 */
export function initWebSocketServer(_server: HttpServer, store?: MessageStore): WebSocketServer {
  if (wss) return wss;
  if (store) messageStore = store;

  wss = new WebSocketServer({ noServer: true });

  // The upgrade has been allowed by then (middleware/own-pages.ts). Without the request, which only
  // tests leave out, the key in the first message decides.
  wss.on("connection", (ws, req?: IncomingMessage) => {
    const sessionId = randomUUID();
    const client: WsClient = {
      ws,
      sessionId,
      authenticated: false,
      isTrusted: req !== undefined && (!isFromAnotherDevice(req.headers) || hasValidKey(req.headers)),
      isFromElsewhere: req !== undefined && isFromAnotherDevice(req.headers),
      identity: "user",
      subscriptions: new Set<string>(),
      lastSeqSeen: 0,
      messageTimestamps: [],
      typingTimestamps: [],
      isAlive: true,
    };

    clients.set(sessionId, client);
    startLivenessSweep();

    // Send auth challenge
    send(client, { type: "auth_challenge" });

    // Auth timeout
    const authTimeout = setTimeout(() => {
      if (!client.authenticated) {
        send(client, { type: "error", code: "auth_timeout", message: "Authentication timed out" });
        ws.close(4002, "Auth timeout");
      }
    }, AUTH_TIMEOUT_MS);

    // Ping/pong keepalive: the shared sweep pings; this marks the answer.
    ws.on("pong", () => {
      client.isAlive = true;
    });

    ws.on("message", (raw) => {
      let msg: WsClientMessage;
      try {
        msg = JSON.parse(raw.toString()) as WsClientMessage;
      } catch {
        send(client, { type: "error", code: "parse_error", message: "Invalid JSON" });
        return;
      }

      // Auth response must come first
      if (!client.authenticated) {
        if (msg.type === "auth_response" || msg.type === "auth") {
          clearTimeout(authTimeout);
          handleAuth(client, msg);
        } else {
          send(client, { type: "error", code: "not_authenticated", message: "Send auth_response first" });
        }
        return;
      }

      switch (msg.type) {
        case "message":
          handleMessage(client, msg);
          break;
        case "typing":
          handleTyping(client, msg);
          break;
        case "sync":
          handleSync(client, msg);
          break;
        case "ack":
          handleAck(client, msg);
          break;
        case "subscribe":
          handleSubscribe(client, msg);
          break;
        case "unsubscribe":
          handleUnsubscribe(client, msg);
          break;
        case "stream_request":
          // Stream requests will be handled by the streaming bridge (task 5)
          send(client, {
            type: "error",
            code: "not_implemented",
            message: "Streaming not yet available",
            relatedId: msg.id,
          });
          break;
        case "stream_cancel":
          // Will be implemented with streaming bridge
          break;
        // Session v2 message types
        case "session_connect":
          handleSessionConnect(client, msg).catch((err) => {
            logWarn("session_connect error", { error: String(err) });
          });
          break;
        case "session_disconnect":
          handleSessionDisconnect(client, msg).catch((err) => {
            logWarn("session_disconnect error", { error: String(err) });
          });
          break;
        case "session_input":
          handleSessionInput(client, msg).catch((err) => {
            logWarn("session_input error", { error: String(err) });
          });
          break;
        case "session_interrupt":
          handleSessionInterrupt(client, msg).catch((err) => {
            logWarn("session_interrupt error", { error: String(err) });
          });
          break;
        case "session_permission_response":
          handleSessionPermissionResponse(client, msg).catch((err) => {
            logWarn("session_permission_response error", { error: String(err) });
          });
          break;
        default:
          send(client, { type: "error", code: "unknown_type", message: `Unknown message type: ${msg.type}` });
      }
    });

    // adj-bgpup: disconnect cleanup must run on BOTH close and error. A socket
    // that errors (ECONNRESET behind a tunnel, abrupt peer loss) does not
    // always emit 'close' promptly, and until it does the client stayed in the
    // registry and kept its bridge listeners. Single-shot so the two paths
    // can't double-clean.
    let disconnected = false;
    const handleDisconnect = (): void => {
      if (disconnected) return;
      disconnected = true;
      clearTimeout(authTimeout);
      clients.delete(sessionId);
      if (clients.size === 0) stopLivenessSweep();
      logInfo("ws client disconnected", { sessionId });

      // adj-zm2fh: was dynamic import; now static. Cleanup is sync.
      try {
        const bridge = getSessionBridge();
        // Clean up output listener
        if (client.outputHandler) {
          bridge.connector.offOutput(client.outputHandler);
        }
        for (const s of bridge.registry.getAll()) {
          if (s.connectedClients.has(client.sessionId)) {
            bridge.disconnectClient(s.id, client.sessionId).catch(() => {});
          }
        }
      } catch (err) {
        logWarn("WS close cleanup failed", { error: String(err) });
      }
    };

    ws.on("close", handleDisconnect);

    ws.on("error", (err) => {
      logInfo("ws client error", { sessionId, error: err.message });
      try {
        ws.terminate();
      } catch {
        // Already destroyed.
      }
      handleDisconnect();
    });
  });

  // Subscribe to EventBus events and relay to WS clients
  const eventBus = getEventBus();
  eventBus.on("agent:status_changed", (data) => {
    broadcast({
      type: "typing",
      from: data.agent,
      state: data.status === "working" ? "thinking" : "stopped",
    });
    // adj-bgpup: the same event, in the shape the crew view needs.
    broadcast({
      type: "agent_status",
      from: data.agent,
      status: data.status,
      timestamp: new Date().toISOString(),
    });
  });

  logInfo("WebSocket server initialized", { path: "/ws/chat" });

  return wss;
}

/**
 * Get the WebSocket server instance.
 */
export function getWsServer(): WebSocketServer | null {
  return wss;
}

/**
 * Get connected client count.
 */
export function getWsClientCount(): number {
  return clients.size;
}

/**
 * Get authenticated client count.
 */
export function getWsAuthenticatedCount(): number {
  let count = 0;
  for (const client of clients.values()) {
    if (client.authenticated) count++;
  }
  return count;
}

/**
 * Send a message to all authenticated WebSocket clients.
 * Used by other services (e.g., streaming bridge) to push data.
 */
export function wsBroadcast(msg: WsServerMessage): void {
  const seq = nextSeq();
  msg.seq = seq;
  addToReplay(msg);
  broadcast(msg);
}

/**
 * Inject the conversation store used to resolve membership for room-scoped
 * fan-out. Called once at startup, mirroring how the message store is wired.
 */
export function setConversationStore(store: ConversationStore): void {
  conversationStore = store;
}

/**
 * Room-scoped fan-out (adj-164.4.3).
 *
 * Unlike {@link wsBroadcast} (which blasts every authenticated client), this
 * delivers ONLY to clients that are BOTH (a) a member of the conversation and
 * (b) actively subscribed to it. Non-member agents receive nothing — this is
 * the authorization boundary for channel real-time delivery.
 *
 * Operator exemption (adj-egziw): a subscribed client authenticated as the
 * operator ({@link OPERATOR_IDENTITY}) is delivered to regardless of membership.
 * Agent-created channels seed only the creating agent as a member, and every
 * REST read surface already serves the operator any channel's history, so the
 * membership gate here only made open operator clients (iOS/web) silently
 * stale. The subscribe opt-in still applies — nothing blasts unsubscribed tabs.
 *
 * The message is still sequenced and buffered for replay so subscribed clients
 * can recover gaps via `sync`.
 */
export function wsBroadcastToConversation(conversationId: string, msg: WsServerMessage): void {
  // Without a conversation store we cannot resolve membership, so a fan-out
  // would either leak to everyone or to no one. Fail closed: deliver to no one.
  if (!conversationStore) {
    logWarn("wsBroadcastToConversation: no conversation store configured, dropping", {
      conversationId,
    });
    return;
  }

  const memberIds = new Set(conversationStore.getMembers(conversationId).map((m) => m.memberId));

  const seq = nextSeq();
  msg.seq = seq;
  // Buffer for replay so a reconnecting subscribed member can recover this message.
  addToReplay(msg);

  for (const client of clients.values()) {
    if (!client.authenticated) continue;
    // Membership gate — operator exempt (adj-egziw), agents fail-closed.
    if (!memberIds.has(client.identity) && client.identity !== OPERATOR_IDENTITY) continue;
    if (!client.subscriptions.has(conversationId)) continue;
    send(client, msg);
  }
}

/**
 * Shut down the WebSocket server.
 */
export function closeWsServer(): void {
  if (wss) {
    stopLivenessSweep();
    for (const client of clients.values()) {
      client.ws.close(1001, "Server shutting down");
    }
    clients.clear();
    conversationStore = null;
    wss.close();
    wss = null;
    logInfo("WebSocket server closed");
  }
}
