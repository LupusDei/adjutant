/**
 * Direct message delivery: send a DM to an agent (or the user).
 *
 * The message is stored and broadcast to the apps here. The agent's open Claude Code sessions get
 * it through the plugin's hooks: at their next stop, or right away when they are idle (see
 * claude-session-service.ts). Until a hook has handed it over, it stays pending, and the agent can
 * also read it with read_messages.
 *
 * Callers: the user→agent REST route (`POST /api/messages`), the avatar's `send_message` command
 * tool, the `direct_message` MCP tool, and the task-assignment notice. The agent→user MCP path
 * (with its APNS push) keeps its own handler — a different direction with different delivery.
 */

import type { MessageStore } from "./message-store.js";
import type { EventStore } from "./event-store.js";
import { wsBroadcast } from "./ws-server.js";
import { toPublicMessageAttachment } from "./attachment-store.js";
import { dmConversationId } from "./conversation-store.js";
import { getClaudeSessionService } from "./claude-session-service.js";
import { logInfo } from "../utils/logger.js";

export type DirectMessageRole = "user" | "agent";

export interface DirectMessageDeps {
  store: Pick<MessageStore, "insertMessage">;
  /** Optional timeline store; only used when {@link DirectMessageInput.emitEvent} is set. */
  eventStore?: Pick<EventStore, "insertEvent"> | undefined;
}

export interface DirectMessageInput {
  /** Sender id — e.g. "user" (the Commander) or "adjutant-coordinator" (the avatar). */
  from: string;
  /** Recipient: an agent name, "user", or the legacy "mayor/" alias. */
  to: string;
  body: string;
  role: DirectMessageRole;
  threadId?: string | undefined;
  metadata?: Record<string, unknown> | undefined;
  /** Emit a `message_sent` timeline event (requires an eventStore). Default false. */
  emitEvent?: boolean | undefined;
  /** Ids of previously-uploaded (unlinked) attachments to link to this message (adj-203). */
  attachmentIds?: string[] | undefined;
}

export interface DirectMessageResult {
  messageId: string;
  timestamp: string;
  conversationId: string;
  /**
   * How many open Claude Code sessions of the recipient will get the message: at their next stop,
   * or right away when idle. 0 means no session of that name reports to Adjutant, so nothing hands
   * it over; it is stored, and the agent sees it only if it reads its messages.
   */
  deliveredToSessions: number;
  /**
   * The open sessions found for the recipient's name. The same number as `deliveredToSessions`
   * now that every open session gets its messages; kept because callers in two repos read it.
   * It says that a session reports to Adjutant, not that the agent is busy or attentive.
   */
  sessionsFound: number;
}

/**
 * Store a direct message, broadcast it, and count the recipient's open sessions, which get it
 * through their hooks. Never throws on the counting: without the session service it reports 0.
 */
export function deliverDirectMessage(deps: DirectMessageDeps, input: DirectMessageInput): DirectMessageResult {
  const { from, to, body, role } = input;

  // DM peer normalization mirrors the user/MCP paths: "mayor/" is the legacy "user" alias,
  // and dmConversationId is order-independent over the (sender, recipient) pair.
  const dmPeer = to === "mayor/" ? "user" : to;
  const conversationId = dmConversationId(from, dmPeer);

  const insertInput: Parameters<MessageStore["insertMessage"]>[0] = {
    agentId: from,
    recipient: to,
    role,
    body,
    conversationId,
  };
  if (input.threadId !== undefined) insertInput.threadId = input.threadId;
  if (input.metadata !== undefined) insertInput.metadata = input.metadata;
  if (input.attachmentIds !== undefined) insertInput.attachmentIds = input.attachmentIds;
  const message = deps.store.insertMessage(insertInput);

  wsBroadcast({
    type: "chat_message",
    id: message.id,
    from,
    to,
    body: message.body,
    timestamp: message.createdAt,
    threadId: message.threadId ?? undefined,
    conversationId: message.conversationId ?? undefined,
    metadata: message.metadata ?? undefined,
    // adj-203: carry linked image attachments so web + iOS render them inline in real
    // time — as the PUBLIC DTO only (adj-203.2.5.1: never leak the absolute storagePath).
    attachments:
      message.attachments !== undefined && message.attachments.length > 0
        ? message.attachments.map(toPublicMessageAttachment)
        : undefined,
  });

  if (input.emitEvent && deps.eventStore) {
    deps.eventStore.insertEvent({
      eventType: "message_sent",
      agentId: from,
      action: `Message to ${to}`,
      detail: { to, threadId: input.threadId },
      messageId: message.id,
    });
  }

  const sessionsFound = getClaudeSessionService()?.openSessionsFor(to).length ?? 0;
  logInfo("direct message queued", { from, to, messageId: message.id, sessionsFound });

  return {
    messageId: message.id,
    timestamp: message.createdAt,
    conversationId,
    deliveredToSessions: sessionsFound,
    sessionsFound,
  };
}

/** {@link deliverDirectMessage} for callers that await. */
export function deliverDirectMessageAwaited(
  deps: DirectMessageDeps,
  input: DirectMessageInput,
): Promise<DirectMessageResult> {
  return Promise.resolve(deliverDirectMessage(deps, input));
}
