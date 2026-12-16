/**
 * The Claude Code sessions that the plugin's hooks report, and how messages reach them.
 *
 * The hook inputs come from tests/fixtures/claude-hooks.json, which says which of them a real
 * Claude Code run produced and which follow the documentation. The stores are real, on an
 * in-memory database.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createClaudeSessionStore } from "../../src/services/claude-session-store.js";
import {
  createClaudeSessionService,
  type ClaudeSession,
  type ClaudeSessionService,
  type HookInput,
} from "../../src/services/claude-session-service.js";
import { runMigrations } from "../../src/services/database.js";
import { createMessageStore, type MessageStore } from "../../src/services/message-store.js";

const HOOKS = JSON.parse(readFileSync(join(__dirname, "../fixtures/claude-hooks.json"), "utf-8")) as Record<
  string,
  HookInput
>;
const hook = (name: string, changes: Partial<HookInput> = {}): HookInput => ({ ...HOOKS[name]!, ...changes });
const SESSION = HOOKS["SessionStart"]!.session_id;
const FOLDER = HOOKS["SessionStart"]!.cwd!;
const PROJECT = { projectId: "p-scratch", projectName: "Scratch Pad" };

let db: Database.Database;
let messages: MessageStore;
let service: ClaudeSessionService;
let broadcasts: ClaudeSession[];
let alive: Set<number>;

function build(): ClaudeSessionService {
  return createClaudeSessionService({
    store: createClaudeSessionStore(db),
    messageStore: messages,
    projectAt: (folder) => (folder.startsWith(FOLDER) ? PROJECT : undefined),
    projectName: (id) => (id === PROJECT.projectId ? PROJECT.projectName : undefined),
    broadcast: (session) => broadcasts.push(session),
    isAlive: (pid) => alive.has(pid),
    pollMs: 10,
    waitMs: 200,
  });
}

function sendToSession(agentId: string, body: string, from = "user"): void {
  messages.insertMessage({ agentId: from, recipient: agentId, role: from === "user" ? "user" : "agent", body });
}

beforeEach(() => {
  db = new Database(":memory:");
  runMigrations(db);
  messages = createMessageStore(db);
  broadcasts = [];
  alive = new Set([4242]);
  service = build();
});

afterEach(() => {
  db.close();
});

describe("what the hooks report", () => {
  it("lists a new session under the project of its folder", () => {
    service.handleHook(hook("SessionStart"), { pid: 4242 });

    const [session] = service.list();
    expect(session).toMatchObject({
      id: SESSION,
      projectId: "p-scratch",
      projectName: "Scratch Pad",
      cwd: FOLDER,
      status: "finished",
      title: null,
    });
    expect(session?.agentId).toMatch(/^scratch-pad-[0-9a-f]{4}$/);
    expect(broadcasts).toHaveLength(1);
  });

  it("follows the session through working, waiting, finished and ended", () => {
    const statuses: string[] = [];
    for (const name of ["SessionStart", "UserPromptSubmit", "Notification", "Stop", "SessionEnd"]) {
      service.handleHook(hook(name), { pid: 4242 });
      statuses.push(service.get(SESSION)!.status);
    }
    expect(statuses).toEqual(["finished", "working", "waiting", "finished", "ended"]);
    expect(service.get(SESSION)?.endedAt).not.toBeNull();
    expect(service.list()).toEqual([]);
    expect(service.list({ endedWithinMs: 60_000 })).toHaveLength(1);
  });

  it("counts a turn that failed, such as one without a valid login, as finished, and keeps its messages", () => {
    service.handleHook(hook("UserPromptSubmit"), { pid: 4242 });
    const agentId = service.get(SESSION)!.agentId;
    sendToSession(agentId, "Are you there?");

    expect(service.handleHook(hook("StopFailure"), { pid: 4242 })).toEqual({});
    expect(service.get(SESSION)?.status).toBe("finished");
    expect(messages.getPendingForRecipient(agentId)).toHaveLength(1);
  });

  it("titles the session after the first line of its first prompt", () => {
    service.handleHook(hook("UserPromptSubmit"), {});
    service.handleHook(hook("UserPromptSubmit", { prompt: "Something else" }), {});
    expect(service.get(SESSION)?.title).toBe("Reply with just: hi");
  });

  it("keeps a long title short", () => {
    service.handleHook(hook("UserPromptSubmit", { prompt: `${"x".repeat(200)}\nmore` }), {});
    expect(service.get(SESSION)?.title).toHaveLength(80);
  });

  it("treats a tool use as work again after it waited for permission", () => {
    service.handleHook(hook("Notification"), {});
    service.handleHook(hook("Stop", { hook_event_name: "PostToolUse" }), {});
    expect(service.get(SESSION)?.status).toBe("working");
  });

  it("ignores notifications that don't wait for the user", () => {
    service.handleHook(hook("UserPromptSubmit"), {});
    service.handleHook(hook("Notification", { notification_type: "auth_success" }), {});
    expect(service.get(SESSION)?.status).toBe("working");
  });

  it("names a session of the desktop app after its conversation there, like its MCP connection", () => {
    service.handleHook(hook("SessionStart"), { hostSessionId: "local_079d3145" });
    service.handleHook(hook("SessionStart", { session_id: "other" }), { hostSessionId: "local_079d3145" });
    expect(service.get("other")?.agentId).toBe(service.get(SESSION)?.agentId);
  });

  // A `claude` started from inside a desktop session inherits CLAUDE_CODE_HOST_SESSION_ID and
  // CLAUDE_CODE_BRIDGE_SESSION_ID (seen with Claude Code 2.1.329: its hooks got the parent's values).
  it("doesn't take the name of the desktop session that started it while that one runs", () => {
    alive.add(5151);
    const desktop = { hostSessionId: "local_079d3145", remoteSessionId: "session_01abc" };
    service.handleHook(hook("SessionStart"), { pid: 4242, ...desktop });
    service.handleHook(hook("SessionStart", { session_id: "child" }), { pid: 5151, ...desktop });

    expect(service.get("child")?.agentId).not.toBe(service.get(SESSION)?.agentId);
    expect(service.get("child")?.remoteUrl).toBeNull();
    expect(service.get(SESSION)?.remoteUrl).not.toBeNull();
  });

  it("gives the name back to the conversation once its old process is gone", () => {
    const desktop = { hostSessionId: "local_079d3145" };
    service.handleHook(hook("SessionStart"), { pid: 4242, ...desktop });
    alive.delete(4242);
    service.handleHook(hook("SessionStart", { session_id: "resumed" }), { pid: 6161, ...desktop });

    expect(service.get("resumed")?.agentId).toBe(service.get(SESSION)?.agentId);
  });

  it("uses the name it was given", () => {
    service.handleHook(hook("SessionStart"), { agentName: "selendis" });
    expect(service.get(SESSION)?.agentId).toBe("selendis");
  });

  it("keeps the name when the user clears the conversation, and ends the old session", () => {
    service.handleHook(hook("SessionStart"), { pid: 4242 });
    const name = service.get(SESSION)?.agentId;
    service.handleHook(hook("SessionStart", { session_id: "after-clear", source: "clear" }), { pid: 4242 });

    expect(service.get("after-clear")?.agentId).toBe(name);
    expect(service.get(SESSION)?.status).toBe("ended");
    expect(service.agentForPid(4242)).toBe(name);
  });

  it("links to the session in the Claude app while Remote Control is on", () => {
    service.handleHook(hook("SessionStart"), {});
    expect(service.get(SESSION)?.remoteUrl).toBeNull();
    service.handleHook(hook("UserPromptSubmit"), { remoteSessionId: "session_015xa4" });
    expect(service.get(SESSION)?.remoteUrl).toBe("https://claude.ai/code/session_015xa4");
  });

  it("ends sessions whose process is gone", () => {
    service.handleHook(hook("SessionStart"), { pid: 4242 });
    service.handleHook(hook("SessionStart", { session_id: "gone" }), { pid: 77 });
    expect(service.sweep()).toBe(1);
    expect(service.get("gone")?.status).toBe("ended");
    expect(service.get(SESSION)?.status).toBe("finished");
  });
});

describe("messages at the next stop", () => {
  it("lets the session stop when nothing waits for it", () => {
    service.handleHook(hook("UserPromptSubmit"), {});
    expect(service.handleHook(hook("Stop"), {})).toEqual({});
  });

  it("passes messages on when the session stops, once, and says they come from Adjutant", () => {
    service.handleHook(hook("UserPromptSubmit"), {});
    const name = service.get(SESSION)!.agentId;
    sendToSession(name, "Please also update the README.");
    sendToSession(name, "Done with T-4?", "selendis");

    const reply = service.handleHook(hook("Stop"), {});
    expect(reply).toMatchObject({ decision: "block" });
    const reason = "reason" in reply ? reply.reason : "";
    expect(reason).toContain("written in the Adjutant app, not typed here by the user");
    expect(reason).toContain("doesn't approve anything");
    expect(reason).toContain("From the user:\nPlease also update the README.");
    expect(reason).toContain("From selendis:\nDone with T-4?");
    expect(reason).toContain('send_message({ to: "user" or "selendis", body })');
    expect(service.get(SESSION)?.status).toBe("working");

    expect(service.handleHook(hook("Stop", { stop_hook_active: true }), {})).toEqual({});
    expect(service.get(SESSION)?.status).toBe("finished");
  });

  it("says when a message answers a question", () => {
    service.handleHook(hook("SessionStart"), {});
    const name = service.get(SESSION)!.agentId;
    messages.insertMessage({ agentId: "user", recipient: name, role: "user", body: "SQLite", metadata: { questionId: "q1" } });
    const reply = service.handleHook(hook("Stop"), {});
    expect("reason" in reply ? reply.reason : "").toContain("From the user, answering your question:\nSQLite");
  });

  it("leaves messages for other agents alone", () => {
    service.handleHook(hook("SessionStart"), {});
    sendToSession("someone-else", "Not for you");
    expect(service.handleHook(hook("Stop"), {})).toEqual({});
  });

  it("passes on what was written in the day before the session started, but nothing older", () => {
    // The service's own clock, not a faked Date: it keeps the Date.now it was built with.
    service = createClaudeSessionService({
      store: createClaudeSessionStore(db),
      messageStore: messages,
      projectAt: () => PROJECT,
      now: () => Date.parse("2026-12-16T09:00:00Z"),
    });
    service.handleHook(hook("SessionStart"), { agentName: "treasurer" });
    sendToSession("treasurer", "Last evening's numbers?");
    sendToSession("treasurer", "Last week's numbers?");
    // SQLite writes its own time, without the T and Z of an ISO time.
    db.prepare("UPDATE messages SET created_at = '2026-12-15 20:00:00' WHERE body LIKE 'Last evening%'").run();
    db.prepare("UPDATE messages SET created_at = '2026-12-09 20:00:00' WHERE body LIKE 'Last week%'").run();

    const reply = service.handleHook(hook("Stop"), {});
    const reason = "reason" in reply ? reply.reason : "";
    expect(reason).toContain("Last evening's numbers?");
    expect(reason).not.toContain("Last week's numbers?");
  });
});

describe("waking an idle session", () => {
  async function idleSession(): Promise<string> {
    service.handleHook(hook("SessionStart"), { pid: 4242 });
    service.handleHook(hook("Stop"), { pid: 4242 });
    return service.get(SESSION)!.agentId;
  }

  it("wakes the waiter when a message comes", async () => {
    const name = await idleSession();
    const waiting = service.wait(hook("Stop"), {}, Date.now());
    setTimeout(() => {
      sendToSession(name, "Are you there?");
    }, 30);
    const outcome = await waiting;
    expect(outcome.kind).toBe("message");
    expect(outcome.kind === "message" ? outcome.text : "").toContain("Are you there?");
  });

  it("answers at once when a message is already there", async () => {
    const name = await idleSession();
    sendToSession(name, "Waiting for you");
    expect((await service.wait(hook("Stop"), {}, Date.now())).kind).toBe("message");
  });

  it("asks the waiter to ask again when nothing came", async () => {
    await idleSession();
    expect(await service.wait(hook("Stop"), {}, Date.now())).toEqual({ kind: "none" });
  });

  it("keeps one waiter per session: a newer one sends the older home", async () => {
    await idleSession();
    const older = service.wait(hook("Stop"), {}, 1000);
    const newer = service.wait(hook("Stop"), {}, 2000);
    expect(await older).toEqual({ kind: "stop" });
    expect(await service.wait(hook("Stop"), {}, 1000)).toEqual({ kind: "stop" });
    expect(await newer).toEqual({ kind: "none" });
  });

  it("sends the waiter home when the user writes a prompt in the session", async () => {
    await idleSession();
    const startedAt = Date.now() - 1;
    const waiting = service.wait(hook("Stop"), {}, startedAt);
    service.handleHook(hook("UserPromptSubmit"), {});
    expect(await waiting).toEqual({ kind: "stop" });
    expect(await service.wait(hook("Stop"), {}, startedAt)).toEqual({ kind: "stop" });
  });

  it("sends the waiter home when the session ends", async () => {
    await idleSession();
    const waiting = service.wait(hook("Stop"), {}, Date.now());
    service.handleHook(hook("SessionEnd"), {});
    expect(await waiting).toEqual({ kind: "stop" });
    expect(await service.wait(hook("Stop"), {}, Date.now())).toEqual({ kind: "stop" });
  });

  it("sends the waiter home when the process is gone", async () => {
    await idleSession();
    const waiting = service.wait(hook("Stop"), {}, Date.now());
    alive.clear();
    service.sweep();
    expect(await waiting).toEqual({ kind: "stop" });
  });

  it("lets go when the waiter hangs up", async () => {
    await idleSession();
    const hangUp = new AbortController();
    const waiting = service.wait(hook("Stop"), {}, Date.now(), hangUp.signal);
    hangUp.abort();
    expect(await waiting).toEqual({ kind: "none" });
  });
});

describe("notes that are not addressed to the agent", () => {
  // Channel posts go to a room, not to one agent, so they reach its members' sessions as notes.
  it("passes a note on at the next stop of each open session of the agent", () => {
    service.handleHook(hook("SessionStart"), { pid: 4242, agentName: "kerrigan" });

    expect(service.notify("kerrigan", "[CHANNEL #ops | from raynor] standup")).toBe(1);
    expect(service.notify("raynor", "nobody here")).toBe(0);

    const reply = service.handleHook(hook("Stop"), { pid: 4242 });
    expect(reply).toMatchObject({ decision: "block" });
    const text = (reply as { reason: string }).reason;
    expect(text).toContain("[CHANNEL #ops | from raynor] standup");
    expect(text).toContain("not typed here by the user");
    expect(service.handleHook(hook("Stop"), { pid: 4242 })).toEqual({});
  });

  it("wakes an idle session with a note", async () => {
    service.handleHook(hook("SessionStart"), { pid: 4242, agentName: "kerrigan" });
    service.handleHook(hook("Stop"), { pid: 4242 });
    const waiting = service.wait(hook("Stop"), {}, Date.now());
    service.notify("kerrigan", "a post");
    const outcome = await waiting;
    expect(outcome.kind).toBe("message");
  });

  it("puts messages and notes into one text", () => {
    service.handleHook(hook("SessionStart"), { pid: 4242, agentName: "kerrigan" });
    sendToSession("kerrigan", "a direct message");
    service.notify("kerrigan", "a post");

    const reply = service.handleHook(hook("Stop"), { pid: 4242 }) as { reason: string };
    expect(reply.reason).toContain("a direct message");
    expect(reply.reason).toContain("a post");
  });

  it("drops the notes of a session that ended", () => {
    service.handleHook(hook("SessionStart"), { pid: 4242, agentName: "kerrigan" });
    service.notify("kerrigan", "a post");
    service.handleHook(hook("SessionEnd"), { pid: 4242 });

    service.handleHook(hook("SessionStart"), { pid: 4242, agentName: "kerrigan" });
    expect(service.handleHook(hook("Stop"), { pid: 4242 })).toEqual({});
  });
});
