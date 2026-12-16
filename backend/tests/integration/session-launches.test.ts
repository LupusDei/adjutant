/**
 * Adjutant starts Claude sessions, stops them, and gives sessions personas.
 *
 * The routes and services are the real ones, over HTTP, and so are the plugin's hook scripts.
 * What would start a real Claude Code is played by stand-ins on the PATH
 * (tests/fixtures/stub-bin): `tmux` runs the command as a plain background process, and `claude`
 * runs the plugin's SessionStart hooks the way Claude Code does and then waits until it is hung up
 * on. A real `claude` is never run.
 */

import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";

import Database from "better-sqlite3";
import express from "express";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const { PROJECTS } = vi.hoisted(() => ({ PROJECTS: [] as { id: string; name: string; path: string }[] }));
vi.mock("../../src/services/projects-service.js", () => ({
  listProjects: () => ({ success: true, data: PROJECTS }),
  getProject: (id: string) => ({ success: true, data: PROJECTS.find((project) => project.id === id) }),
}));

import { claudeHooksRouter } from "../../src/routes/claude-hooks.js";
import { createPersonaHookRouter } from "../../src/routes/persona-hook.js";
import { createSessionLaunchRouter } from "../../src/routes/session-launches.js";
import { sessionsRouter } from "../../src/routes/sessions.js";
import { createMemoryStore } from "../../src/services/adjutant/memory-store.js";
import { createClaudeSessionStore } from "../../src/services/claude-session-store.js";
import {
  createClaudeSessionService,
  setClaudeSessionService,
  type ClaudeSession,
  type ClaudeSessionService,
} from "../../src/services/claude-session-service.js";
import { dmConversationId } from "../../src/services/conversation-store.js";
import { runMigrations } from "../../src/services/database.js";
import { createMessageStore, type MessageStore } from "../../src/services/message-store.js";
import { createPersonaService, type PersonaService } from "../../src/services/persona-service.js";
import { createSessionLaunchStore } from "../../src/services/session-launch-store.js";
import { createSessionLauncher, type SessionLauncher } from "../../src/services/session-launcher.js";
import { createSessionPersonas, type SessionPersonas } from "../../src/services/session-personas.js";
import type { Persona } from "../../src/types/personas.js";

const STUB_BIN = join(__dirname, "../fixtures/stub-bin");
const HOOKS_DIR = join(__dirname, "../../../hooks");
const HOOKS = JSON.parse(readFileSync(join(__dirname, "../fixtures/claude-hooks.json"), "utf-8")) as Record<
  string,
  Record<string, unknown>
>;

/** Raynor and Uncle Bob as they are in a real Adjutant. Raynor made himself, with a callsign. */
const RAYNOR = {
  name: "Raynor",
  description: "Marshal turned rebel leader. Ships working software not by brilliance but by refusing to let the team down.",
  traits: { architecture_focus: 7, product_design: 8, uiux_focus: 2, qa_scalability: 5, qa_correctness: 13, testing_unit: 10, testing_acceptance: 12, modular_architecture: 7, business_objectives: 10, technical_depth: 10, code_review: 13, documentation: 3 },
};
const UNCLE_BOB = {
  name: "Uncle Bob",
  description: "A deep architect with a passion for clean well tested software",
  traits: { architecture_focus: 17, product_design: 0, uiux_focus: 0, qa_scalability: 3, qa_correctness: 2, testing_unit: 9, testing_acceptance: 15, modular_architecture: 15, business_objectives: 5, technical_depth: 16, code_review: 16, documentation: 2 },
};

let http: Server;
let url: string;
let db: Database.Database;
let folder: string;
let stubState: string;
let socket: string;
let messages: MessageStore;
let service: ClaudeSessionService;
let personaService: PersonaService;
let personas: SessionPersonas;
let launcher: SessionLauncher;
let raynor: Persona;
let uncleBob: Persona;
let launcherEnv: NodeJS.ProcessEnv;

/** Tell the stand-in for Claude Code how to behave (see stub-bin/claude). */
function playClaude(behaviour: Record<string, string | undefined>): void {
  Object.assign(launcherEnv, behaviour);
}

/** Routes the server forwards to the services of the current test. */
let launchRouter: express.Router;
let personaHookRouter: express.Router;

async function api(method: string, path: string, body?: unknown): Promise<{ status: number; body: any }> {
  const response = await fetch(`${url}${path}`, {
    method,
    headers: { "Content-Type": "application/json" },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  // The tests read fields of different answers; each is checked where it is used.
  return { status: response.status, body: (await response.json()) as any };
}

function start(body: Record<string, unknown>): Promise<{ status: number; body: any }> {
  return api("POST", "/api/sessions/start", { projectId: "p-shop", permissionMode: "ask", ...body });
}

/** What the stand-in tmux kept of a session it ran. */
function stub(tmuxSession: string, what: "args" | "log" | "pid"): string {
  const file = join(stubState, socket, `${tmuxSession}.${what}`);
  return existsSync(file) ? readFileSync(file, "utf-8") : "";
}

function onlyTmuxSession(): string {
  const launch = db.prepare("SELECT tmux_session FROM claude_launches ORDER BY started_at DESC, rowid DESC LIMIT 1").get() as
    | { tmux_session: string }
    | undefined;
  return launch?.tmux_session ?? "";
}

function runHook(script: string, input: Record<string, unknown>, pid: number, env: Record<string, string> = {}) {
  const hook = spawn(join(HOOKS_DIR, script), [String(pid)], { env: { ...process.env, ADJUTANT_URL: url, ...env } });
  let stdout = "";
  hook.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString()));
  hook.stdin.end(JSON.stringify(input));
  return new Promise<{ status: number | null; stdout: string }>((resolve) =>
    hook.on("close", (status) => { resolve({ status, stdout }); }),
  );
}

async function until(check: () => boolean, ms = 3000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!check()) {
    if (Date.now() > deadline) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

beforeAll(async () => {
  const app = express()
    .use(express.json())
    .use("/hooks/claude", claudeHooksRouter)
    .use("/hooks/persona", (req, res, next) => personaHookRouter(req, res, next))
    .use("/api/sessions", (req, res, next) => launchRouter(req, res, next))
    .use("/api/sessions", sessionsRouter);
  await new Promise<void>((listening) => {
    http = app.listen(0, "127.0.0.1", () => { listening(); });
  });
  url = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
});

beforeEach(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), "adjutant-launch-")));
  stubState = join(folder, "stub-tmux");
  socket = `test-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
  PROJECTS.splice(0, PROJECTS.length, { id: "p-shop", name: "Corner Shop", path: folder });

  db = new Database(":memory:");
  runMigrations(db);
  messages = createMessageStore(db);
  personaService = createPersonaService(db);
  raynor = personaService.createPersona(RAYNOR);
  personaService.linkCallsignPersona("raynor", raynor.id);
  uncleBob = personaService.createPersona(UNCLE_BOB);

  const memoryStore = createMemoryStore(db);
  memoryStore.insertLearning({
    category: "technical",
    topic: "receipts",
    content: "The receipt printer needs the ESC/POS cut command after each receipt.",
    sourceType: "agent",
    sourceRef: "raynor",
    confidence: 0.8,
  });

  const store = createSessionLaunchStore(db);
  const records = createClaudeSessionStore(db);
  personas = createSessionPersonas({ store, personas: personaService, memoryStore, messageStore: messages });
  launcherEnv = {
    ...process.env,
    PATH: [STUB_BIN, process.env["PATH"] ?? ""].join(delimiter),
    STUB_TMUX_DIR: stubState,
    ADJUTANT_TMUX_SOCKET: socket,
  };
  launcher = createSessionLauncher({
    store,
    personas,
    personaService,
    project: (id) => PROJECTS.find((project) => project.id === id),
    adjutantUrl: url,
    promptDir: join(folder, "prompts"),
    env: launcherEnv,
    pidOf: (id) => records.get(id)?.pid ?? undefined,
    startTimeoutMs: 2500,
    pollMs: 50,
  });
  service = createClaudeSessionService({
    store: records,
    messageStore: messages,
    projectAt: (path) => (path.startsWith(folder) ? { projectId: "p-shop", projectName: "Corner Shop" } : undefined),
    projectName: () => "Corner Shop",
    nameFor: (own) => personas.nameFor(own),
    describe: (record) => {
      const persona = personas.personaOf(record.agentId);
      return { persona: persona ? { id: persona.id, name: persona.name } : null, ...launcher.describe(record.id) };
    },
    pollMs: 20,
    waitMs: 300,
  });
  setClaudeSessionService(service);
  launchRouter = createSessionLaunchRouter({ launcher, personas });
  personaHookRouter = createPersonaHookRouter({ launcher, personas });
});

afterEach(() => {
  // Hang up on every stand-in that still runs.
  const dir = join(stubState, socket);
  if (existsSync(dir)) {
    for (const name of new Set(db.prepare("SELECT tmux_session FROM claude_launches").all().map((row) => (row as { tmux_session: string }).tmux_session))) {
      const pid = Number(stub(name, "pid"));
      if (pid > 0) {
        try {
          process.kill(pid, "SIGKILL");
        } catch {
          // Gone already.
        }
      }
    }
  }
  setClaudeSessionService(undefined);
  db.close();
  rmSync(folder, { recursive: true, force: true });
});

afterAll(() => {
  http.closeAllConnections();
  http.close();
});

describe("starting a session", () => {
  it("runs claude with Remote Control in the project, as the persona, and lists it once it reported", async () => {
    const result = await start({ personaId: raynor.id, permissionMode: "auto" });

    expect(result.status).toBe(201);
    const session = result.body.data.session as ClaudeSession;
    expect(session).toMatchObject({
      agentId: "raynor",
      projectId: "p-shop",
      cwd: folder,
      persona: { id: raynor.id, name: "Raynor" },
      startedByAdjutant: true,
      permissionMode: "auto",
    });

    const args = stub(onlyTmuxSession(), "args").trim().split("\n");
    expect(args[0]).toMatch(/stub-bin\/claude$/);
    expect(args.slice(1, 7)).toEqual(["--remote-control", "raynor", "--name", "raynor", "--permission-mode", "auto"]);
    expect(args[args.indexOf("--session-id") + 1]).toBe(session.id);
    // The persona's prompt is in a file, not on the command line.
    const promptFile = args[args.indexOf("--append-system-prompt-file") + 1]!;
    expect(readFileSync(promptFile, "utf-8")).toContain("# Agent Persona: Raynor");
    expect(args.join(" ")).not.toContain("Marshal turned rebel");

    const listed = (await api("GET", "/api/sessions")).body.data as ClaudeSession[];
    expect(listed.map((s) => s.id)).toEqual([session.id]);
  });

  it("tells the session its memories and chat through the SessionStart hook, without repeating the system prompt", async () => {
    messages.insertMessage({
      agentId: "raynor",
      recipient: "user",
      role: "agent",
      body: "The terminal takes a test payment now.",
      conversationId: dmConversationId("raynor", "user"),
    });

    await start({ personaId: raynor.id });

    const screen = stub(onlyTmuxSession(), "log");
    const hookOutput = JSON.parse(screen.split("\n").find((line) => line.startsWith("{"))!) as {
      hookSpecificOutput: { hookEventName: string; additionalContext: string };
    };
    expect(hookOutput.hookSpecificOutput.hookEventName).toBe("SessionStart");
    const context = hookOutput.hookSpecificOutput.additionalContext;
    expect(context).toContain("ESC/POS cut command");
    expect(context).toContain("The terminal takes a test payment now.");
    expect(context).not.toContain("# Agent Persona");
  });

  it("asks permission in Claude Code's default mode, and bypasses it in bypassPermissions", async () => {
    await start({ permissionMode: "ask" });
    expect(stub(onlyTmuxSession(), "args")).toContain("--permission-mode\ndefault\n");

    await start({ permissionMode: "bypass" });
    expect(stub(onlyTmuxSession(), "args")).toContain("--permission-mode\nbypassPermissions\n");
  });

  it("gives the session a shell's environment, not the server's keys", async () => {
    Object.assign(launcherEnv, { RUNWAYML_API_SECRET: "rw-test", ANTHROPIC_API_KEY: "sk-test" });
    await start({});
    const names = stub(onlyTmuxSession(), "log").split("\n").find((line) => line.startsWith("environment:")) ?? "";
    expect(names).toContain(" ADJUTANT_AGENT_ID ");
    expect(names).toContain(" ADJUTANT_URL ");
    expect(names).not.toContain("RUNWAYML_API_SECRET");
    expect(names).not.toContain("ANTHROPIC_API_KEY");
  });

  it("gives a session without a persona a name of its own and no system prompt file", async () => {
    const result = await start({});
    const session = result.body.data.session as ClaudeSession;
    expect(session.agentId).toMatch(/^corner-shop-[0-9a-f]{4}$/);
    expect(session.persona).toBeNull();
    expect(stub(onlyTmuxSession(), "args")).not.toContain("--append-system-prompt-file");
  });

  it("continues the persona's last conversation in the project", async () => {
    const first = (await start({ personaId: raynor.id })).body.data.session as ClaudeSession;
    await api("POST", `/api/sessions/${first.id}/stop`);

    const again = await start({ personaId: raynor.id, resume: true });
    expect(again.status).toBe(201);
    expect(again.body.data).toMatchObject({ resumed: true, session: { id: first.id, agentId: "raynor", status: "finished" } });
    const args = stub(onlyTmuxSession(), "args");
    expect(args).toContain(`--resume\n${first.id}\n`);
    expect(args).not.toContain("--session-id");

    // Stop ends the session that runs now.
    const tmuxSession = onlyTmuxSession();
    expect(stub(tmuxSession, "pid")).not.toBe("");
    expect((await api("POST", `/api/sessions/${first.id}/stop`)).status).toBe(200);
    expect(stub(tmuxSession, "pid")).toBe("");
  });

  it("starts afresh when asked to continue but the persona has no conversation here", async () => {
    const result = await start({ personaId: raynor.id, resume: true });
    expect(result.body.data.resumed).toBe(false);
  });

  it("refuses a persona that is in another session already", async () => {
    await start({ personaId: raynor.id });
    const second = await start({ personaId: raynor.id });
    expect(second.status).toBe(409);
    expect(second.body.error.message).toContain("Raynor is in another session already");
  });

  it("refuses while Claude Code is logged out, and says how to log in", async () => {
    playClaude({ STUB_CLAUDE_LOGGED_IN: "0" });
    const result = await start({});
    expect(result.status).toBe(503);
    expect(result.body.error).toMatchObject({ code: "logged_out" });
    expect(result.body.error.message).toContain("claude auth login");
    expect(onlyTmuxSession()).toBe("");
  });

  it("ends a session stuck at the Remote Control question and says what to do once", async () => {
    playClaude({ STUB_CLAUDE_SCREEN: "Enable Remote Control? (y/n)" });
    const result = await start({ personaId: raynor.id });

    expect(result.status).toBe(422);
    expect(result.body.error.code).toBe("remote_control_prompt");
    expect(result.body.error.message).toContain("claude --remote-control");
    expect(stub(onlyTmuxSession(), "pid")).toBe("");
    const launch = db.prepare("SELECT status, problem FROM claude_launches").get() as { status: string; problem: string };
    expect(launch.status).toBe("failed");
    // The persona is free again.
    delete launcherEnv["STUB_CLAUDE_SCREEN"];
    const again = await start({ personaId: raynor.id });
    expect(again.body.error?.message ?? "").toBe("");
    expect(again.status).toBe(201);
  });

  it("tells when Claude Code doesn't trust the folder", async () => {
    playClaude({ STUB_CLAUDE_SCREEN: "Error: Workspace not trusted. Run claude interactively in this folder first.", STUB_CLAUDE_EXIT: "1" });
    const result = await start({});
    expect(result.status).toBe(422);
    expect(result.body.error.code).toBe("folder_trust");
    expect(result.body.error.message).toContain(`cd ${folder} && claude`);
  });

  it("frees a persona whose start was under way when Adjutant stopped", async () => {
    const store = createSessionLaunchStore(db);
    store.saveLaunch({
      id: "0b7c9a52-4d1e-4f7a-8c2b-1e5d3f9a7c60",
      tmuxSession: "adjutant-raynor-0b7c9a52",
      agentId: "raynor",
      projectId: "p-shop",
      personaId: raynor.id,
      permissionMode: "ask",
      resumedSession: null,
      status: "starting",
      problem: null,
      startedAt: new Date().toISOString(),
      endedAt: null,
    });
    expect(store.isStarting(raynor.id)).toBe(true);
    createSessionLauncher({ store, personas, personaService, project: () => undefined, adjutantUrl: url, env: launcherEnv });
    expect(store.isStarting(raynor.id)).toBe(false);
  });

  it("checks what it is asked", async () => {
    expect((await start({ permissionMode: "yolo" })).status).toBe(400);
    expect((await start({ projectId: "p-elsewhere" })).status).toBe(404);
    expect((await start({ personaId: "no-such-persona" })).status).toBe(404);
  });
});

describe("stopping a session", () => {
  it("ends the tmux session and Claude Code, and lists the session as ended", async () => {
    const session = (await start({})).body.data.session as ClaudeSession;
    const tmuxSession = onlyTmuxSession();
    const pid = Number(stub(tmuxSession, "pid"));

    const result = await api("POST", `/api/sessions/${session.id}/stop`);

    expect(result.status).toBe(200);
    expect(result.body.data.session.status).toBe("ended");
    await until(() => {
      try {
        process.kill(pid, 0);
        return false;
      } catch {
        return true;
      }
    });
  });

  it("only stops sessions Adjutant started", async () => {
    const claude = spawn("sleep", ["30"]);
    await runHook("report.sh", HOOKS["SessionStart"]!, claude.pid!);
    const result = await api("POST", `/api/sessions/${HOOKS["SessionStart"]!["session_id"] as string}/stop`);
    claude.kill();
    expect(result.status).toBe(409);
    expect(result.body.error.code).toBe("not_started_here");
  });
});

describe("a persona for a session the user started", () => {
  const desktop = { CLAUDE_CODE_HOST_SESSION_ID: "local_079d3145" };

  async function userSession() {
    const claude = spawn("sleep", ["30"]);
    const input = { ...HOOKS["SessionStart"]!, cwd: folder };
    await runHook("report.sh", input, claude.pid!, desktop);
    return { claude, id: input.session_id as string, input };
  }

  it("renames the session to the persona, which then gets the persona's messages", async () => {
    const { claude, id } = await userSession();
    const own = service.get(id)!.agentId;

    const result = await api("PUT", `/api/sessions/${id}/persona`, { personaId: uncleBob.id });

    expect(result.status).toBe(200);
    expect(result.body.data.session).toMatchObject({ agentId: "uncle-bob", persona: { name: "Uncle Bob" }, startedByAdjutant: false });
    expect(personaService.getPersonaByCallsign("uncle-bob")?.id).toBe(uncleBob.id);

    messages.insertMessage({ agentId: "user", recipient: "uncle-bob", role: "user", body: "Review the payment module." });
    const stop = await runHook("report.sh", { ...HOOKS["Stop"]!, cwd: folder }, claude.pid!, desktop);
    const reason = (JSON.parse(stop.stdout) as { reason: string }).reason;
    expect(reason).toContain("From now on, you are Uncle Bob.");
    expect(reason).toContain("Review the payment module.");

    const back = await api("PUT", `/api/sessions/${id}/persona`, { personaId: null });
    expect(back.body.data.session).toMatchObject({ agentId: own, persona: null });
    claude.kill();
  });

  it("keeps the persona after a compaction, and in the cleared conversation of the same desktop session", async () => {
    const { claude, id, input } = await userSession();
    await api("PUT", `/api/sessions/${id}/persona`, { personaId: uncleBob.id });

    const compact = await runHook("persona.sh", { ...input, source: "compact" }, claude.pid!, desktop);
    const context = (JSON.parse(compact.stdout) as { hookSpecificOutput: { additionalContext: string } }).hookSpecificOutput
      .additionalContext;
    expect(context).toContain("# Agent Persona: Uncle Bob");
    expect(context).toContain('goes by "uncle-bob"');

    const cleared = { ...input, session_id: "5b0c2f1e-8d1a-4f7e-9c3b-2a6d4e8f0a11", source: "clear" };
    const afterClear = await runHook("persona.sh", cleared, claude.pid!, desktop);
    expect(afterClear.stdout).toContain("Agent Persona: Uncle Bob");
    expect(service.get(cleared.session_id)?.agentId).toBe("uncle-bob");
    claude.kill();
  });

  it("says nothing to a session without a persona", async () => {
    const { claude, input } = await userSession();
    const result = await runHook("persona.sh", input, claude.pid!, desktop);
    expect(result).toEqual({ status: 0, stdout: "{}\n" });
    claude.kill();
  });

  it("stays quiet and quick when Adjutant isn't running", async () => {
    const started = Date.now();
    const result = await runHook("persona.sh", HOOKS["SessionStart"]!, process.pid, { ADJUTANT_URL: "http://127.0.0.1:9" });
    expect(result).toEqual({ status: 0, stdout: "" });
    expect(Date.now() - started).toBeLessThan(4000);
  });

  it("won't give a persona that another session has", async () => {
    await start({ personaId: raynor.id });
    const { claude, id } = await userSession();
    const result = await api("PUT", `/api/sessions/${id}/persona`, { personaId: raynor.id });
    expect(result.status).toBe(409);
    claude.kill();
  });

  it("won't take the persona from a session Adjutant started as that persona", async () => {
    const session = (await start({ personaId: raynor.id })).body.data.session as ClaudeSession;
    const result = await api("PUT", `/api/sessions/${session.id}/persona`, { personaId: null });
    expect(result.status).toBe(409);
    expect(result.body.error.message).toContain("started as Raynor");
  });
});

describe("the start options", () => {
  it("list the personas with the session that has each and their last conversations", async () => {
    const session = (await start({ personaId: raynor.id })).body.data.session as ClaudeSession;
    const options = (await api("GET", "/api/sessions/start-options")).body.data;
    expect(options.claude).toEqual({ ready: true, problem: null });
    expect(options.personas).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "Raynor", agentId: "raynor", sessionId: session.id, lastConversations: [expect.objectContaining({ projectId: "p-shop", sessionId: session.id })] }),
        expect.objectContaining({ name: "Uncle Bob", agentId: null, sessionId: null, lastConversations: [] }),
      ]),
    );
  });
});
