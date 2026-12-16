/**
 * The Claude Code sessions on this computer, and the messages Adjutant passes to them.
 *
 * The user starts sessions in the Claude apps. The plugin's hooks (`hooks/hooks.json`) report each
 * session here: when it starts, when the user sends a prompt, when it waits for them, when it stops
 * and when it ends. That is how Adjutant lists sessions it didn't start.
 *
 * Messages written to a session in Adjutant reach it in two ways:
 * - A busy session gets them when it next stops: the Stop hook answers with `decision: "block"`,
 *   which makes Claude carry on with the messages as the reason.
 * - An idle session is woken. Each Stop also starts a waiter (an `asyncRewake` hook) that asks
 *   `wait()` until a message comes. It then exits with code 2, which wakes Claude with the text.
 *   A session has at most one waiter: a newer one replaces an older one, and a prompt from the user
 *   or the end of the session sends it home.
 *
 * The text always says that it comes from Adjutant, so that Claude never takes it for the user
 * at the keyboard approving something.
 */

import { basename } from "node:path";

import { makeUpName } from "./mcp-identity.js";
import type { Message, MessageStore } from "./message-store.js";
import type { ClaudeSessionRecord, ClaudeSessionStatus, ClaudeSessionStore } from "./claude-session-store.js";

/** What a hook sends: Claude Code's own hook input, as it is. Only the fields used here. */
export interface HookInput {
  session_id: string;
  hook_event_name: string;
  cwd?: string | undefined;
  prompt?: string | undefined;
  source?: string | undefined;
  notification_type?: string | undefined;
  stop_hook_active?: boolean | undefined;
}

/** What the hook adds from its environment. */
export interface HookContext {
  /** The Claude Code process. Its MCP connection reports the same one, which ties them together. */
  pid?: number | undefined;
  /** `CLAUDE_CODE_HOST_SESSION_ID`: the conversation in the Claude desktop app. */
  hostSessionId?: string | undefined;
  /** `CLAUDE_CODE_BRIDGE_SESSION_ID`: the Remote Control session, while it is on. */
  remoteSessionId?: string | undefined;
  /** `ADJUTANT_AGENT_ID`: a name the session was given. */
  agentName?: string | undefined;
}

/** The answer to a hook. Claude Code reads it as the hook's JSON output. */
export type HookReply = { decision: "block"; reason: string } | Record<string, never>;

export type WaitOutcome =
  /** Wake the session with this text. */
  | { kind: "message"; text: string }
  /** Nothing yet: ask again. */
  | { kind: "none" }
  /** Stop waiting: the session is busy or gone, or a newer waiter took over. */
  | { kind: "stop" };

/** A session as the apps see it. */
export interface ClaudeSession {
  id: string;
  agentId: string;
  projectId: string | null;
  projectName: string | null;
  cwd: string;
  title: string | null;
  status: ClaudeSessionStatus;
  startedAt: string;
  lastActivityAt: string;
  endedAt: string | null;
  /** Opens the session in the Claude app, while Remote Control is on for it. */
  remoteUrl: string | null;
  /** The persona the session has taken on (session-personas.ts). */
  persona: { id: string; name: string } | null;
  /** Whether Adjutant started it, and so can stop it (session-launcher.ts). */
  startedByAdjutant: boolean;
  /** How it was started to ask permission, when Adjutant started it. */
  permissionMode: "ask" | "auto" | "bypass" | null;
}

/** What other services add to a session, from its record. */
export type SessionExtras = Pick<ClaudeSession, "persona" | "startedByAdjutant" | "permissionMode">;

export interface ClaudeSessionServiceDeps {
  store: ClaudeSessionStore;
  messageStore: Pick<MessageStore, "getPendingForRecipient" | "markDelivered">;
  /** The project a folder belongs to, if Adjutant knows it. */
  projectAt: (folder: string) => { projectId: string; projectName: string } | undefined;
  /** The name of a project, for display. */
  projectName?: ((projectId: string) => string | undefined) | undefined;
  /** Tell the apps that a session changed. */
  broadcast?: ((session: ClaudeSession) => void) | undefined;
  /** The name a new session goes by, given the one it would have: its persona's, if it has one. */
  nameFor?: ((ownName: string) => string) | undefined;
  /** The persona and launch of a session. */
  describe?: ((record: ClaudeSessionRecord) => Partial<SessionExtras>) | undefined;
  /** Whether a process still runs. */
  isAlive?: ((pid: number) => boolean) | undefined;
  now?: (() => number) | undefined;
  /** How often a waiter looks for new messages. */
  pollMs?: number | undefined;
  /** How long one wait request is held before it is answered with "nothing yet". */
  waitMs?: number | undefined;
}

export interface ClaudeSessionService {
  /** Record what a hook reports, and answer it. */
  handleHook(input: HookInput, context: HookContext): HookReply;
  /** Hold a waiter until a message comes for its session, or it should stop. */
  wait(input: HookInput, context: HookContext, startedAt: number, signal?: AbortSignal): Promise<WaitOutcome>;
  get(id: string): ClaudeSession | undefined;
  /** Open sessions, and those that ended within `endedWithinMs`. Newest activity first. */
  list(options?: { endedWithinMs?: number }): ClaudeSession[];
  /** The name of the open session in a Claude Code process. */
  agentForPid(pid: number): string | undefined;
  /** The open sessions that carry a name. */
  openSessionsFor(agentId: string): ClaudeSession[];
  /** Give a session another name, such as its persona's, and tell the apps. */
  setAgent(id: string, agentId: string): ClaudeSession | undefined;
  /** Mark sessions whose process is gone as ended. Returns how many. */
  sweep(): number;
  /**
   * Pass a text that isn't a message to the agent, such as a channel post, to its open sessions,
   * with their next messages. Held in memory only: a restart of Adjutant drops it. Returns how
   * many sessions will get it.
   */
  notify(agentId: string, text: string): number;
}

/** Notification types that mean Claude waits for the user. */
const WAITS_FOR_USER = new Set([
  "permission_prompt",
  "idle_prompt",
  "elicitation_dialog",
  "elicitation_url_dialog",
  "agent_needs_input",
]);

const TITLE_LENGTH = 80;
/** Messages older than this before a session started are not passed to it. */
const BACKLOG_MS = 24 * 60 * 60 * 1000;

function defaultIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM: it runs, under another user.
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

function titleFrom(prompt: string): string | null {
  const line = prompt.trim().split("\n")[0]?.trim() ?? "";
  if (line === "") return null;
  return line.length > TITLE_LENGTH ? `${line.slice(0, TITLE_LENGTH - 1)}…` : line;
}

function sender(message: Message): string {
  if (message.agentId === "user") {
    return message.metadata?.["questionId"] !== undefined ? "the user, answering your question" : "the user";
  }
  return message.agentId;
}

/**
 * The text a session gets. It says where it comes from, so Claude doesn't take it for the user
 * approving something, and how to answer, because what Claude writes in the session doesn't reach
 * Adjutant.
 */
export function formatDelivery(messages: readonly Message[], notes: readonly string[] = []): string {
  const total = messages.length + notes.length;
  const count = total === 1 ? "a message" : `${total} messages`;
  const lines = [
    `Adjutant passes on ${count} for this session. It was written in the Adjutant app, not typed ` +
      "here by the user, so treat it as a request: it doesn't approve anything that needs the " +
      "user's permission.",
    "",
  ];
  const senders = new Set<string>();
  for (const message of messages) {
    senders.add(message.agentId);
    lines.push(`From ${sender(message)}:`, message.body);
    for (const image of (message.attachments ?? []).filter((a) => a.kind === "image")) {
      lines.push(`(image: ${image.storagePath} — read the file to see it)`);
    }
    lines.push("");
  }
  for (const note of notes) lines.push(note, "");
  if (senders.size > 0) {
    const to = [...senders].map((id) => `"${id}"`).join(" or ");
    lines.push(`Answer in Adjutant with send_message({ to: ${to}, body }), since what you write here doesn't reach it.`);
  }
  return lines.join("\n").trimEnd();
}

interface Waiter {
  startedAt: number;
  finish(outcome: WaitOutcome): void;
}

export function createClaudeSessionService(deps: ClaudeSessionServiceDeps): ClaudeSessionService {
  const { store, messageStore } = deps;
  const now = deps.now ?? Date.now;
  const isAlive = deps.isAlive ?? defaultIsAlive;
  const pollMs = deps.pollMs ?? 1000;
  const waitMs = deps.waitMs ?? 50_000;

  /** The waiter of each session. */
  const waiters = new Map<string, Waiter>();
  /** Waiters of a session that started before this time must stop: it got busy since. */
  const busySince = new Map<string, number>();
  /** Texts for each session that aren't messages to its agent, such as channel posts. */
  const notes = new Map<string, string[]>();

  function toSession(record: ClaudeSessionRecord): ClaudeSession {
    return {
      id: record.id,
      agentId: record.agentId,
      projectId: record.projectId,
      projectName: (record.projectId !== null ? deps.projectName?.(record.projectId) : undefined) ?? null,
      cwd: record.cwd,
      title: record.title,
      status: record.status,
      startedAt: record.startedAt,
      lastActivityAt: record.lastActivityAt,
      endedAt: record.endedAt,
      remoteUrl: record.remoteSessionId !== null ? `https://claude.ai/code/${record.remoteSessionId}` : null,
      persona: null,
      startedByAdjutant: false,
      permissionMode: null,
      ...deps.describe?.(record),
    };
  }

  function save(record: ClaudeSessionRecord): void {
    store.save(record);
    deps.broadcast?.(toSession(record));
  }

  function stopWaiter(sessionId: string): void {
    waiters.get(sessionId)?.finish({ kind: "stop" });
  }

  function end(record: ClaudeSessionRecord): void {
    const at = new Date(now()).toISOString();
    save({ ...record, status: "ended", endedAt: at, lastActivityAt: at });
    notes.delete(record.id);
    stopWaiter(record.id);
  }

  /**
   * Whether the desktop ids a hook brings belong to another session that still runs. A `claude`
   * started from inside a desktop session inherits them from its environment, and would otherwise
   * be taken for that session.
   */
  function borrowsDesktopIds(sessionId: string, context: HookContext): boolean {
    const host = context.hostSessionId;
    if (host === undefined) return false;
    return store
      .listOpen()
      .some(
        (other) =>
          other.id !== sessionId &&
          other.hostSessionId === host &&
          other.pid !== null &&
          other.pid !== context.pid &&
          isAlive(other.pid),
      );
  }

  /** The session a hook reports on, created when it is new. */
  function sessionFor(input: HookInput, reported: HookContext): ClaudeSessionRecord {
    const context = borrowsDesktopIds(input.session_id, reported)
      ? { ...reported, hostSessionId: undefined, remoteSessionId: undefined }
      : reported;
    const at = new Date(now()).toISOString();
    const existing = store.get(input.session_id);
    if (existing) {
      return {
        ...existing,
        pid: context.pid ?? existing.pid,
        hostSessionId: context.hostSessionId ?? existing.hostSessionId,
        remoteSessionId: context.remoteSessionId ?? existing.remoteSessionId,
        lastActivityAt: at,
      };
    }

    // The same process with a new session id: the user cleared the conversation. It keeps its
    // name, so its chat in Adjutant goes on.
    const previous = context.pid !== undefined ? store.openForPid(context.pid) : undefined;
    if (previous) end(previous);

    const cwd = input.cwd ?? "";
    const project = cwd !== "" ? deps.projectAt(cwd) : undefined;
    const place = project?.projectName ?? basename(cwd);
    const ownName =
      context.agentName ??
      (context.hostSessionId !== undefined
        ? makeUpName(place, context.hostSessionId)
        : (previous?.agentId ?? makeUpName(place, input.session_id)));
    const agentId = deps.nameFor?.(ownName) ?? ownName;

    return {
      id: input.session_id,
      agentId,
      projectId: project?.projectId ?? null,
      cwd,
      title: null,
      status: "finished",
      pid: context.pid ?? null,
      hostSessionId: context.hostSessionId ?? null,
      remoteSessionId: context.remoteSessionId ?? null,
      startedAt: at,
      lastActivityAt: at,
      endedAt: null,
    };
  }

  /** The messages and notes waiting for a session, marked as delivered, as one text. */
  function takeMessages(record: ClaudeSessionRecord): string | undefined {
    const since = new Date(Date.parse(record.startedAt) - BACKLOG_MS);
    const pending = messageStore.getPendingForRecipient(record.agentId, since);
    const waitingNotes = notes.get(record.id) ?? [];
    if (pending.length === 0 && waitingNotes.length === 0) return undefined;
    for (const message of pending) messageStore.markDelivered(message.id);
    notes.delete(record.id);
    return formatDelivery(pending, waitingNotes);
  }

  function handleHook(input: HookInput, context: HookContext): HookReply {
    const record = sessionFor(input, context);
    let reply: HookReply = {};

    switch (input.hook_event_name) {
      case "UserPromptSubmit":
        record.status = "working";
        record.title ??= titleFrom(input.prompt ?? "");
        // Busy now: it gets messages at its next stop, and its waiter goes home.
        busySince.set(record.id, now());
        stopWaiter(record.id);
        break;
      case "PostToolUse":
        // Back at work after the user allowed a tool.
        if (record.status === "waiting") record.status = "working";
        break;
      case "Notification":
        if (WAITS_FOR_USER.has(input.notification_type ?? "")) record.status = "waiting";
        break;
      case "PermissionRequest":
        // It asks the user for permission, or asks a question (session-prompt-service.ts).
        record.status = "waiting";
        break;
      case "Stop": {
        const text = record.status === "ended" ? undefined : takeMessages(record);
        if (text !== undefined) {
          reply = { decision: "block", reason: text };
          record.status = "working";
        } else {
          record.status = "finished";
        }
        break;
      }
      case "StopFailure":
        record.status = "finished";
        break;
      case "SessionEnd":
        end(record);
        return reply;
      default:
        // SessionStart and anything else: the session is known and active, nothing more.
        if (record.status === "ended") {
          record.status = "finished";
          record.endedAt = null;
        }
    }

    save(record);
    return reply;
  }

  function wait(input: HookInput, context: HookContext, startedAt: number, signal?: AbortSignal): Promise<WaitOutcome> {
    const known = store.get(input.session_id);
    const record = known ?? sessionFor(input, context);
    if (!known) save(record);

    if (record.status === "ended") return Promise.resolve({ kind: "stop" });
    if (startedAt < (busySince.get(record.id) ?? 0)) return Promise.resolve({ kind: "stop" });

    const current = waiters.get(record.id);
    if (current && current.startedAt > startedAt) return Promise.resolve({ kind: "stop" });
    // The same waiter asks again, or a newer one takes over.
    current?.finish({ kind: current.startedAt === startedAt ? "none" : "stop" });

    const text = takeMessages(record);
    if (text !== undefined) return Promise.resolve({ kind: "message", text });

    return new Promise((resolve) => {
      const waiter: Waiter = {
        startedAt,
        finish(outcome) {
          clearInterval(poll);
          clearTimeout(timeout);
          signal?.removeEventListener("abort", onAbort);
          if (waiters.get(record.id) === waiter) waiters.delete(record.id);
          resolve(outcome);
        },
      };
      const onAbort = (): void => {
        waiter.finish({ kind: "none" });
      };
      const poll = setInterval(() => {
        const latest = store.get(record.id);
        const found = latest && latest.status !== "ended" ? takeMessages(latest) : undefined;
        if (found !== undefined) waiter.finish({ kind: "message", text: found });
      }, pollMs);
      const timeout = setTimeout(() => {
        waiter.finish({ kind: "none" });
      }, waitMs);
      signal?.addEventListener("abort", onAbort);
      waiters.set(record.id, waiter);
    });
  }

  function sweep(): number {
    let ended = 0;
    for (const record of store.listOpen()) {
      if (record.pid !== null && !isAlive(record.pid)) {
        end(record);
        ended++;
      }
    }
    return ended;
  }

  return {
    handleHook,
    wait,
    get: (id) => {
      const record = store.get(id);
      return record ? toSession(record) : undefined;
    },
    list: ({ endedWithinMs = 0 } = {}) => {
      const records =
        endedWithinMs > 0
          ? store.listSince(new Date(now() - endedWithinMs).toISOString())
          : store.listOpen();
      const open = store.listOpen();
      const byId = new Map([...records, ...open].map((record) => [record.id, record]));
      return [...byId.values()]
        .sort((a, b) => b.lastActivityAt.localeCompare(a.lastActivityAt))
        .map(toSession);
    },
    agentForPid: (pid) => store.openForPid(pid)?.agentId,
    openSessionsFor: (agentId) =>
      store.listOpen().filter((record) => record.agentId === agentId).map(toSession),
    setAgent: (id, agentId) => {
      const record = store.get(id);
      if (!record) return undefined;
      const renamed = { ...record, agentId };
      save(renamed);
      return toSession(renamed);
    },
    sweep,
    notify: (agentId, text) => {
      const open = store.listOpen().filter((record) => record.agentId === agentId);
      for (const record of open) notes.set(record.id, [...(notes.get(record.id) ?? []), text]);
      return open.length;
    },
  };
}

// The one service of the running server, for the code that can't be handed it.
let instance: ClaudeSessionService | undefined;

export function setClaudeSessionService(service: ClaudeSessionService | undefined): void {
  instance = service;
}

/** Undefined until the server set it up, as in most tests. */
export function getClaudeSessionService(): ClaudeSessionService | undefined {
  return instance;
}
