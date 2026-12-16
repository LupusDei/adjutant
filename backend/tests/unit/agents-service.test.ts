/**
 * The agents the apps list: one per open Claude Code session, as the plugin's hooks report it.
 *
 * The sessions come from a real session service on an in-memory database, fed with the hook
 * inputs in tests/fixtures/claude-hooks.json.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mockEmit = vi.fn();
vi.mock("../../src/services/event-bus.js", () => ({
  getEventBus: () => ({ emit: mockEmit }),
}));

const mockConnected = vi.fn((): { agentId: string }[] => []);
vi.mock("../../src/services/mcp-server.js", () => ({
  getConnectedAgents: () => mockConnected(),
}));

const mockStatuses = vi.fn(() => new Map<string, { status: string; task?: string; updatedAt: string }>());
vi.mock("../../src/services/mcp-tools/status.js", () => ({
  getAgentStatuses: () => mockStatuses(),
}));

const mockPersona = vi.fn();
vi.mock("../../src/services/persona-service.js", () => ({
  getPersonaService: () => ({ getPersonaByCallsign: mockPersona }),
}));

import { getAgents, resetAgentStatusCache } from "../../src/services/agents-service.js";
import { createClaudeSessionStore } from "../../src/services/claude-session-store.js";
import {
  createClaudeSessionService,
  setClaudeSessionService,
  type ClaudeSessionService,
  type HookInput,
} from "../../src/services/claude-session-service.js";
import { runMigrations } from "../../src/services/database.js";
import { createMessageStore } from "../../src/services/message-store.js";

const HOOKS = JSON.parse(readFileSync(join(__dirname, "../fixtures/claude-hooks.json"), "utf-8")) as Record<
  string,
  HookInput
>;
const hook = (name: string, changes: Partial<HookInput> = {}): HookInput => ({ ...HOOKS[name]!, ...changes });
const FOLDER = HOOKS["SessionStart"]!.cwd!;

let db: Database.Database;
let sessions: ClaudeSessionService;

beforeEach(() => {
  vi.clearAllMocks();
  resetAgentStatusCache();
  db = new Database(":memory:");
  runMigrations(db);
  sessions = createClaudeSessionService({
    store: createClaudeSessionStore(db),
    messageStore: createMessageStore(db),
    projectAt: (folder) => (folder.startsWith(FOLDER) ? { projectId: "p-1", projectName: "Scratch Pad" } : undefined),
    projectName: () => "Scratch Pad",
    isAlive: () => true,
  });
  setClaudeSessionService(sessions);
});

afterEach(() => {
  setClaudeSessionService(undefined);
  db.close();
});

/** Start a session and let it say what it is doing. */
function start(id: string, pid: number, agent?: string): void {
  const context = agent ? { pid, agentName: agent } : { pid };
  sessions.handleHook(hook("SessionStart", { session_id: id }), context);
}

async function agents() {
  const result = await getAgents();
  expect(result.success).toBe(true);
  return result.data ?? [];
}

describe("getAgents", () => {
  it("lists nobody when no session is open", async () => {
    expect(await agents()).toEqual([]);
  });

  it("lists an open session under its name, project and title", async () => {
    start("s-1", 101, "kerrigan");
    sessions.handleHook(hook("UserPromptSubmit", { session_id: "s-1" }), { pid: 101 });

    const [agent] = await agents();
    expect(agent).toMatchObject({
      id: "kerrigan",
      name: "kerrigan",
      type: "agent",
      project: "Scratch Pad",
      status: "working",
      sessionId: "s-1",
    });
    expect(agent?.currentTask).toBe(sessions.get("s-1")?.title);
    expect(agent?.lastActivity).toBe(sessions.get("s-1")?.lastActivityAt);
  });

  it("shows a session that waits for the user as blocked, and one that finished as idle", async () => {
    start("s-1", 101, "waits");
    sessions.handleHook(hook("Notification", { session_id: "s-1" }), { pid: 101 });
    start("s-2", 102, "done");

    const byName = new Map((await agents()).map((a) => [a.name, a]));
    expect(byName.get("waits")?.status).toBe("blocked");
    expect(byName.get("done")?.status).toBe("idle");
  });

  it("leaves out sessions that ended", async () => {
    start("s-1", 101, "gone");
    sessions.handleHook(hook("SessionEnd", { session_id: "s-1" }), { pid: 101 });

    expect(await agents()).toEqual([]);
  });

  it("says whether the session is connected over MCP", async () => {
    start("s-1", 101, "linked");
    start("s-2", 102, "unlinked");
    mockConnected.mockReturnValue([{ agentId: "linked" }]);

    const byName = new Map((await agents()).map((a) => [a.name, a]));
    expect(byName.get("linked")?.isLive).toBe(true);
    expect(byName.get("unlinked")?.isLive).toBe(false);
  });

  it("takes the task an agent reported with set_status over the session's title", async () => {
    start("s-1", 101, "busy");
    mockStatuses.mockReturnValue(new Map([["busy", { status: "working", task: "Fixing the login", updatedAt: "x" }]]));

    const [agent] = await agents();
    expect(agent?.currentTask).toBe("Fixing the login");
  });

  it("adds the persona of the agent's name", async () => {
    start("s-1", 101, "raynor");
    mockPersona.mockImplementation((name: string) =>
      name === "raynor" ? { id: "persona-1", source: "hand-crafted" } : undefined,
    );

    const [agent] = await agents();
    expect(agent).toMatchObject({ personaId: "persona-1", personaSource: "hand-crafted" });
  });

  it("tells the event bus when an agent's status changes", async () => {
    start("s-1", 101, "flip");
    await agents();
    sessions.handleHook(hook("UserPromptSubmit", { session_id: "s-1" }), { pid: 101 });
    await agents();

    expect(mockEmit).toHaveBeenCalledWith("agent:status_changed", expect.objectContaining({ agent: "flip", status: "working" }));
  });

  it("lists nobody, without failing, before the session service exists", async () => {
    setClaudeSessionService(undefined);
    expect(await agents()).toEqual([]);
  });
});
