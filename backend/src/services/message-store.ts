import { randomUUID } from "node:crypto";
import type Database from "better-sqlite3";

import type { AttachmentStore, MessageAttachment, PublicMessageAttachment } from "./attachment-store.js";
import { toPublicMessageAttachment } from "./attachment-store.js";

export interface Message {
  id: string;
  sessionId: string | null;
  agentId: string;
  recipient: string | null;
  role: "user" | "agent" | "system" | "announcement";
  body: string;
  metadata: Record<string, unknown> | null;
  deliveryStatus: "pending" | "sent" | "delivered" | "read" | "failed";
  eventType: string | null;
  threadId: string | null;
  conversationId: string | null;
  createdAt: string;
  updatedAt: string;
  /**
   * Image attachments linked to this message (adj-203). Present (possibly empty)
   * only when the store was constructed with an AttachmentStore; otherwise
   * undefined so legacy callers/serialization are unchanged.
   */
  attachments?: MessageAttachment[];
}

/**
 * Client-facing message shape (adj-203.2.5.1): identical to {@link Message} except
 * `attachments` is the PUBLIC DTO (no absolute `storagePath`). Every serializer that
 * sends a message to web/iOS (REST responses, WS payloads) must emit this, never the
 * internal Message whose attachments carry the server filesystem path.
 */
export type ClientMessage = Omit<Message, "attachments"> & {
  attachments?: PublicMessageAttachment[];
};

/** Convert an internal Message to its client-safe form, stripping storagePath. */
export function toClientMessage(message: Message): ClientMessage {
  const { attachments, ...rest } = message;
  return attachments !== undefined
    ? { ...rest, attachments: attachments.map(toPublicMessageAttachment) }
    : rest;
}

export interface Thread {
  threadId: string;
  messageCount: number;
  latestBody: string;
  latestCreatedAt: string;
  agentId: string;
}

interface InsertMessageInput {
  id?: string;
  agentId: string;
  recipient?: string;
  role: "user" | "agent" | "system" | "announcement";
  body: string;
  metadata?: Record<string, unknown>;
  sessionId?: string;
  threadId?: string;
  conversationId?: string;
  eventType?: string;
  /** Ids of previously-uploaded (unlinked) attachments to link to this message (adj-203). */
  attachmentIds?: string[];
}

interface GetMessagesOptions {
  agentId?: string;
  /**
   * Strict SENDER filter (`agent_id = ?`), unlike `agentId` which widens to the DM-shaped
   * `(agent_id = ? OR (role='user' AND recipient = ?))`. This one COMPOSES with conversationId,
   * so "what did kerrigan say in this channel" is expressible (adj-xbszj). `agentId` cannot do
   * that: it is skipped entirely once a conversationId is present.
   */
  senderId?: string;
  recipient?: string;
  threadId?: string;
  conversationId?: string;
  sessionId?: string;
  before?: string;
  beforeId?: string;
  after?: string;
  afterId?: string;
  limit?: number;
}

interface SearchOptions {
  agentId?: string | undefined;
  /** Scope FTS results strictly to one conversation (takes precedence over agentId). */
  conversationId?: string | undefined;
  limit?: number | undefined;
}

interface UnreadCount {
  agentId: string;
  count: number;
}

export interface UnreadAgentSummary {
  agentId: string;
  unreadCount: number;
  latestBody: string;
  latestCreatedAt: string;
}

/** Raw row shape from SQLite before camelCase mapping */
interface MessageRow {
  id: string;
  session_id: string | null;
  agent_id: string;
  recipient: string | null;
  role: string;
  body: string;
  metadata: string | null;
  delivery_status: string;
  event_type: string | null;
  thread_id: string | null;
  conversation_id: string | null;
  created_at: string;
  updated_at: string;
}

interface ThreadRow {
  thread_id: string;
  message_count: number;
  latest_body: string;
  latest_created_at: string;
  agent_id: string;
}

function rowToMessage(row: MessageRow): Message {
  return {
    id: row.id,
    sessionId: row.session_id,
    agentId: row.agent_id,
    recipient: row.recipient,
    role: row.role as Message["role"],
    body: row.body,
    metadata: row.metadata !== null ? (JSON.parse(row.metadata) as Record<string, unknown>) : null,
    deliveryStatus: row.delivery_status as Message["deliveryStatus"],
    eventType: row.event_type,
    threadId: row.thread_id,
    conversationId: row.conversation_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToThread(row: ThreadRow): Thread {
  return {
    threadId: row.thread_id,
    messageCount: row.message_count,
    latestBody: row.latest_body,
    latestCreatedAt: row.latest_created_at,
    agentId: row.agent_id,
  };
}

export interface MessageStore {
  insertMessage(input: InsertMessageInput): Message;
  getMessage(id: string): Message | null;
  getMessages(opts: GetMessagesOptions): Message[];
  getPendingForRecipient(recipient: string, since?: Date): Message[];
  markDelivered(id: string): void;
  markRead(id: string): void;
  /** Marks what an agent wrote to one reader. Its messages to others stay undelivered or unread. */
  markAllRead(agentId: string, reader: string): void;
  searchMessages(query: string, opts?: SearchOptions): Message[];
  /** How many messages the user has not read yet, by the agent that wrote them. */
  getUnreadCounts(): UnreadCount[];
  getUnreadSummaries(limit?: number): UnreadAgentSummary[];
  getThreads(agentId?: string): Thread[];
}

export interface CreateMessageStoreOptions {
  /**
   * When provided, insertMessage links `attachmentIds` and all reads
   * (insertMessage/getMessage/getMessages) hydrate `Message.attachments`
   * (adj-203). Omit to keep the legacy attachment-free behavior.
   */
  attachmentStore?: AttachmentStore;
}

export function createMessageStore(
  db: Database.Database,
  options: CreateMessageStoreOptions = {},
): MessageStore {
  const attachmentStore = options.attachmentStore;

  /** Attach hydrated attachments when an AttachmentStore is configured. */
  function hydrate(message: Message): Message {
    if (attachmentStore === undefined) return message;
    message.attachments = attachmentStore.getByMessageId(message.id);
    return message;
  }

  const insertStmt = db.prepare(`
    INSERT INTO messages (id, session_id, agent_id, recipient, role, body, metadata, delivery_status, event_type, thread_id, conversation_id, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, datetime('now'), datetime('now'))
  `);

  const getByIdStmt = db.prepare("SELECT * FROM messages WHERE id = ?");
  const getRowidStmt = db.prepare("SELECT rowid AS rowid FROM messages WHERE id = ?");

  /**
   * The monotonic insertion key for a message id, or undefined when the id is unknown.
   * Used only to anchor cursor pagination to the same key the ORDER BY sorts on.
   */
  function rowidOf(messageId: string): number | undefined {
    const row = getRowidStmt.get(messageId) as { rowid: number } | undefined;
    return row?.rowid;
  }

  const pendingForRecipientStmt = db.prepare(`
    SELECT * FROM messages WHERE recipient = ? AND delivery_status = 'pending'
    ORDER BY created_at ASC, rowid ASC
  `);

  const pendingForRecipientSinceStmt = db.prepare(`
    SELECT * FROM messages WHERE recipient = ? AND delivery_status = 'pending'
    AND created_at >= datetime(?)
    ORDER BY created_at ASC, rowid ASC
  `);

  const markDeliveredStmt = db.prepare(`
    UPDATE messages SET delivery_status = 'delivered', updated_at = datetime('now')
    WHERE id = ? AND delivery_status = 'pending'
  `);

  const markReadStmt = db.prepare(`
    UPDATE messages SET delivery_status = 'read', updated_at = datetime('now') WHERE id = ?
  `);

  const markAllReadStmt = db.prepare(`
    UPDATE messages SET delivery_status = 'read', updated_at = datetime('now')
    WHERE agent_id = ? AND recipient = ? AND delivery_status != 'read'
  `);

  const unreadCountsStmt = db.prepare(`
    SELECT agent_id, COUNT(*) as count FROM messages
    WHERE recipient = 'user' AND delivery_status != 'read'
    GROUP BY agent_id
  `);

  return {
    insertMessage(input: InsertMessageInput): Message {
      const id = input.id ?? randomUUID();
      const metadataJson = input.metadata !== undefined ? JSON.stringify(input.metadata) : null;

      insertStmt.run(
        id,
        input.sessionId ?? null,
        input.agentId,
        input.recipient ?? null,
        input.role,
        input.body,
        metadataJson,
        input.eventType ?? null,
        input.threadId ?? null,
        input.conversationId ?? null,
      );

      // Link any supplied attachments to this message, then hydrate them onto
      // the returned Message (adj-203). No-op when no attachmentStore is wired.
      if (attachmentStore !== undefined && input.attachmentIds !== undefined) {
        for (const attachmentId of input.attachmentIds) {
          attachmentStore.linkToMessage(attachmentId, id);
        }
      }

      const row = getByIdStmt.get(id) as MessageRow;
      return hydrate(rowToMessage(row));
    },

    getMessage(id: string): Message | null {
      const row = getByIdStmt.get(id) as MessageRow | undefined;
      return row !== undefined ? hydrate(rowToMessage(row)) : null;
    },

    getMessages(opts: GetMessagesOptions): Message[] {
      const conditions: string[] = [];
      const params: unknown[] = [];

      // conversationId takes precedence: when present, scope strictly to that
      // conversation and skip the legacy agent/recipient widening that caused
      // wrong-thread bleed (adj-164). The agentId widening only applies in the
      // backwards-compatible path where no conversationId is supplied.
      if (opts.conversationId !== undefined) {
        conditions.push("conversation_id = ?");
        params.push(opts.conversationId);
      } else if (opts.agentId !== undefined) {
        conditions.push("(agent_id = ? OR (role = 'user' AND recipient = ?))");
        params.push(opts.agentId, opts.agentId);
      }

      // Composes with ANY scope above — a channel read narrowed to one speaker, or a strict
      // sender filter on its own.
      if (opts.senderId !== undefined) {
        conditions.push("agent_id = ?");
        params.push(opts.senderId);
      }

      if (opts.recipient !== undefined) {
        conditions.push("recipient = ?");
        params.push(opts.recipient);
      }

      if (opts.threadId !== undefined) {
        conditions.push("thread_id = ?");
        params.push(opts.threadId);
      }

      if (opts.sessionId !== undefined) {
        conditions.push("session_id = ?");
        params.push(opts.sessionId);
      }

      // Resolve beforeId to timestamp when before is missing (iOS sends only beforeId)
      if (opts.beforeId !== undefined && opts.before === undefined) {
        const ref = getByIdStmt.get(opts.beforeId) as MessageRow | undefined;
        if (ref) opts.before = ref.created_at;
      }

      // Composite cursor pagination: (created_at, rowid) — the SAME key pair the ORDER BY uses,
      // so a page boundary can never straddle a same-second tie (adj-cax0y). rowid is resolved
      // from the caller's message id; it is an internal ordering key and never leaves the store.
      if (opts.before !== undefined) {
        const beforeRowid = opts.beforeId !== undefined ? rowidOf(opts.beforeId) : undefined;
        if (beforeRowid !== undefined) {
          conditions.push("(created_at < ? OR (created_at = ? AND rowid < ?))");
          params.push(opts.before, opts.before, beforeRowid);
        } else {
          conditions.push("created_at < ?");
          params.push(opts.before);
        }
      }

      if (opts.after !== undefined) {
        const afterRowid = opts.afterId !== undefined ? rowidOf(opts.afterId) : undefined;
        if (afterRowid !== undefined) {
          conditions.push("(created_at > ? OR (created_at = ? AND rowid > ?))");
          params.push(opts.after, opts.after, afterRowid);
        } else {
          conditions.push("created_at > ?");
          params.push(opts.after);
        }
      }

      const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
      const limitClause = opts.limit !== undefined ? "LIMIT ?" : "";
      if (opts.limit !== undefined) {
        params.push(opts.limit);
      }

      // Tiebreak on rowid, NOT id: created_at is second-granular (datetime('now')) and ids are
      // random UUIDs, so `id DESC` ordered same-second bursts at random — measured at 45% of tie
      // groups mis-ordered against true insertion order in production (adj-cax0y). rowid IS
      // insertion order, so this is deterministic and chronological. The created_at STRING FORMAT
      // is deliberately left alone: iOS parses it with fixed formatters, so adding sub-second
      // precision would have broken those consumers instead.
      const sql = `SELECT * FROM messages ${where} ORDER BY created_at DESC, rowid DESC ${limitClause}`;
      const rows = db.prepare(sql).all(...params) as MessageRow[];
      const messages = rows.map(rowToMessage);
      // adj-203.2.6: batch-hydrate attachments in ONE query (avoids N+1 on the
      // chat-history hot path). No-op when no AttachmentStore is wired.
      if (attachmentStore !== undefined) {
        const byMessage = attachmentStore.getByMessageIds(messages.map((m) => m.id));
        for (const message of messages) {
          message.attachments = byMessage.get(message.id) ?? [];
        }
      }
      return messages;
    },

    getPendingForRecipient(recipient: string, since?: Date): Message[] {
      const rows = (
        since
          ? pendingForRecipientSinceStmt.all(recipient, since.toISOString())
          : pendingForRecipientStmt.all(recipient)
      ) as MessageRow[];
      // Hydrated, because a Claude session is handed the paths of a message's images.
      return rows.map((row) => hydrate(rowToMessage(row)));
    },

    markDelivered(id: string): void {
      markDeliveredStmt.run(id);
    },

    markRead(id: string): void {
      markReadStmt.run(id);
    },

    markAllRead(agentId: string, reader: string): void {
      markAllReadStmt.run(agentId, reader);
    },

    searchMessages(query: string, opts?: SearchOptions): Message[] {
      const words = query.trim().split(/\s+/).filter((word) => word !== "");
      if (words.length === 0) return [];
      // Quoted, so nothing in a word counts as FTS5 syntax. The star also finds longer words,
      // because people search while they are still typing.
      const pattern = words.map((word) => `"${word.replace(/"/g, '""')}"*`).join(" ");
      const conditions: string[] = ["m.rowid IN (SELECT rowid FROM messages_fts WHERE messages_fts MATCH ?)"];
      const params: unknown[] = [pattern];

      // conversationId takes precedence: scope strictly to that conversation
      // (no agent/recipient widening — the same bleed-free contract as getMessages).
      if (opts?.conversationId !== undefined) {
        conditions.push("m.conversation_id = ?");
        params.push(opts.conversationId);
      } else if (opts?.agentId !== undefined) {
        conditions.push("(m.agent_id = ? OR (m.role = 'user' AND m.recipient = ?))");
        params.push(opts.agentId, opts.agentId);
      }

      const where = conditions.join(" AND ");
      const limitClause = opts?.limit !== undefined ? "LIMIT ?" : "";
      if (opts?.limit !== undefined) {
        params.push(opts.limit);
      }

      const sql = `SELECT m.* FROM messages m WHERE ${where} ORDER BY m.created_at DESC, m.rowid DESC ${limitClause}`;
      const rows = db.prepare(sql).all(...params) as MessageRow[];
      return rows.map(rowToMessage);
    },

    getUnreadCounts(): UnreadCount[] {
      const rows = unreadCountsStmt.all() as { agent_id: string; count: number }[];
      return rows.map((r) => ({ agentId: r.agent_id, count: r.count }));
    },

    getUnreadSummaries(limit = 8): UnreadAgentSummary[] {
      const sql = `
        SELECT
          agent_id,
          COUNT(*) as unread_count,
          (SELECT body FROM messages m2
           WHERE m2.agent_id = m.agent_id AND m2.recipient = 'user' AND m2.delivery_status != 'read'
           ORDER BY m2.created_at DESC, m2.rowid DESC LIMIT 1) as latest_body,
          MAX(created_at) as latest_created_at
        FROM messages m
        WHERE recipient = 'user' AND delivery_status != 'read'
        GROUP BY agent_id
        ORDER BY latest_created_at DESC
        LIMIT ?
      `;
      const rows = db.prepare(sql).all(limit) as {
        agent_id: string;
        unread_count: number;
        latest_body: string;
        latest_created_at: string;
      }[];
      return rows.map((r) => ({
        agentId: r.agent_id,
        unreadCount: r.unread_count,
        latestBody: r.latest_body,
        latestCreatedAt: r.latest_created_at,
      }));
    },

    getThreads(agentId?: string): Thread[] {
      const conditions: string[] = ["thread_id IS NOT NULL"];
      const params: unknown[] = [];

      if (agentId !== undefined) {
        conditions.push("agent_id = ?");
        params.push(agentId);
      }

      const where = conditions.join(" AND ");

      const sql = `
        SELECT
          thread_id,
          COUNT(*) as message_count,
          (SELECT body FROM messages m2 WHERE m2.thread_id = messages.thread_id ORDER BY created_at DESC, rowid DESC LIMIT 1) as latest_body,
          MAX(created_at) as latest_created_at,
          agent_id
        FROM messages
        WHERE ${where}
        GROUP BY thread_id
        ORDER BY latest_created_at DESC
      `;

      const rows = db.prepare(sql).all(...params) as ThreadRow[];
      return rows.map(rowToThread);
    },
  };
}
