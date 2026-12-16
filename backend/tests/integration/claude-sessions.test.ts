/**
 * A Claude Code session as Adjutant sees it: the plugin's real hook scripts (`hooks/*.sh`) talk to
 * the real routes over HTTP, and a real MCP client connects the way Claude Code does.
 *
 * What only Claude Code itself can do is played here: it starts the hooks with its hook input on
 * stdin (tests/fixtures/claude-hooks.json says which inputs were captured from a real run) and with
 * its own process id. A `sleep` process stands in for Claude Code, so that the waiter can see it
 * end.
 */

import { spawn, type ChildProcess } from "node:child_process";
import { readFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { TextContent } from "@modelcontextprotocol/sdk/types.js";
import Database from "better-sqlite3";
import express from "express";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const { PROJECTS } = vi.hoisted(() => ({
  PROJECTS: [{ id: "p-scratch", name: "Scratch Pad", path: "/private/tmp/claude-501/s/171038984105/scratchpad/exp1" }],
}));
vi.mock("../../src/services/projects-service.js", () => ({
  listProjects: () => ({ success: true, data: PROJECTS }),
  getProject: (id: string) => ({ success: true, data: PROJECTS.find((project) => project.id === id) }),
}));

import { claudeHooksRouter } from "../../src/routes/claude-hooks.js";
import { mcpRouter } from "../../src/routes/mcp.js";
import { sessionsRouter } from "../../src/routes/sessions.js";
import { createClaudeSessionStore } from "../../src/services/claude-session-store.js";
import {
  createClaudeSessionService,
  setClaudeSessionService,
  type ClaudeSession,
  type ClaudeSessionService,
} from "../../src/services/claude-session-service.js";
import { runMigrations } from "../../src/services/database.js";
import { getAgentBySession, resetMcpServer, setSessionLinker, setToolRegistrar } from "../../src/services/mcp-server.js";
import { createMessageStore, type MessageStore } from "../../src/services/message-store.js";

const HOOKS_DIR = join(__dirname, "../../../hooks");
const HOOKS = JSON.parse(readFileSync(join(__dirname, "../fixtures/claude-hooks.json"), "utf-8")) as Record<
  string,
  Record<string, unknown>
>;
const SESSION = HOOKS["SessionStart"]!["session_id"] as string;

let http: Server;
let url: string;
let db: Database.Database;
let messages: MessageStore;
let service: ClaudeSessionService;
/** Stands in for the Claude Code process. */
let claude: ChildProcess;
const clients: Client[] = [];

/**
 * Run a hook script the way Claude Code does, with its input on stdin. Not with spawnSync: that
 * would stop the server in this same process from answering.
 */
function runHook(
  script: string,
  input: Record<string, unknown>,
  pid: number,
  env: Record<string, string> = {},
): Promise<{ status: number | null; stdout: string; stderr: string }> {
  const hook = spawn(join(HOOKS_DIR, script), [String(pid)], { env: { ...process.env, ADJUTANT_URL: url, ...env } });
  let stdout = "";
  let stderr = "";
  hook.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString()));
  hook.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
  hook.stdin.end(JSON.stringify(input));
  return new Promise((resolve) => hook.on("close", (status) => { resolve({ status, stdout, stderr }); }));
}

/** Start a waiter in the background, the way an `asyncRewake` hook runs. */
function startWaiter(pid: number): Promise<{ code: number | null; stderr: string }> {
  const waiter = spawn(join(HOOKS_DIR, "wait.sh"), [String(pid)], {
    env: { ...process.env, ADJUTANT_URL: url },
  });
  let stderr = "";
  waiter.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
  waiter.stdin.end(JSON.stringify(HOOKS["Stop"]));
  return new Promise((resolve) => waiter.on("exit", (code) => { resolve({ code, stderr }); }));
}

async function sessions(): Promise<ClaudeSession[]> {
  const response = await fetch(`${url}/api/sessions`);
  return ((await response.json()) as { data: ClaudeSession[] }).data;
}

async function connect(pid: number): Promise<Client> {
  const client = new Client({ name: "claude-code", version: "2.1.329" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${url}/mcp`), {
      requestInit: { headers: { "X-Agent-Id": "unknown", "X-Claude-Pid": String(pid) } },
    }),
  );
  clients.push(client);
  return client;
}

async function whoami(client: Client): Promise<string> {
  const { content } = await client.callTool({ name: "whoami", arguments: {} });
  return (content as TextContent[])[0]?.text ?? "";
}

beforeAll(async () => {
  const app = express()
    .use(express.json())
    .use("/hooks/claude", claudeHooksRouter)
    .use("/api/sessions", sessionsRouter)
    .use("/mcp", mcpRouter);
  await new Promise<void>((listening) => {
    http = app.listen(0, "127.0.0.1", () => {
      listening();
    });
  });
  url = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
});

beforeEach(() => {
  db = new Database(":memory:");
  runMigrations(db);
  messages = createMessageStore(db);
  service = createClaudeSessionService({
    store: createClaudeSessionStore(db),
    messageStore: messages,
    projectAt: (folder) => {
      const project = PROJECTS.find((p) => folder.startsWith(p.path));
      return project ? { projectId: project.id, projectName: project.name } : undefined;
    },
    projectName: (id) => PROJECTS.find((p) => p.id === id)?.name,
    pollMs: 20,
    waitMs: 300,
  });
  setClaudeSessionService(service);
  resetMcpServer();
  setSessionLinker((pid) => service.agentForPid(pid));
  setToolRegistrar((server) => {
    server.tool("whoami", "Tell who is calling", {}, (_args, { sessionId = "" }) => ({
      content: [{ type: "text", text: getAgentBySession(sessionId) ?? "" }],
    }));
  });
  claude = spawn("sleep", ["60"]);
});

afterEach(async () => {
  claude.kill();
  await Promise.all(clients.splice(0).map((client) => client.close()));
  setClaudeSessionService(undefined);
  db.close();
});

afterAll(() => {
  http.closeAllConnections();
  http.close();
});

describe("the hooks", () => {
  it("make the session appear with its project and status", async () => {
    const result = await runHook("report.sh", HOOKS["SessionStart"]!, claude.pid!);
    expect(result.status).toBe(0);
    expect(await sessions()).toMatchObject([{ id: SESSION, projectName: "Scratch Pad", status: "finished" }]);

    await runHook("report.sh", HOOKS["UserPromptSubmit"]!, claude.pid!);
    expect(await sessions()).toMatchObject([{ status: "working", title: "Reply with just: hi" }]);
  });

  it("pass the desktop app's conversation and Remote Control on", async () => {
    await runHook("report.sh", HOOKS["SessionStart"]!, claude.pid!, {
      CLAUDE_CODE_HOST_SESSION_ID: "local_079d3145",
      CLAUDE_CODE_BRIDGE_SESSION_ID: "session_015xa4",
    });
    expect((await sessions())[0]?.remoteUrl).toBe("https://claude.ai/code/session_015xa4");
  });

  it("hand messages to the session when it stops, as the Stop hook's JSON", async () => {
    await runHook("report.sh", HOOKS["UserPromptSubmit"]!, claude.pid!);
    messages.insertMessage({ agentId: "user", recipient: service.get(SESSION)!.agentId, role: "user", body: "Also run the linter." });

    const result = await runHook("report.sh", HOOKS["Stop"]!, claude.pid!);
    const output = JSON.parse(result.stdout) as { decision: string; reason: string };
    expect(output.decision).toBe("block");
    expect(output.reason).toContain("Also run the linter.");
    expect(output.reason).toContain("not typed here by the user");
  });

  it("stay quiet and quick when Adjutant isn't running", async () => {
    const started = Date.now();
    const result = await runHook("report.sh", HOOKS["Stop"]!, claude.pid!, { ADJUTANT_URL: "http://127.0.0.1:9" });
    expect(result).toMatchObject({ status: 0, stdout: "", stderr: "" });
    expect(Date.now() - started).toBeLessThan(3000);
  });

  it("print nothing when the address answers with something other than Adjutant's JSON", async () => {
    const result = await runHook("report.sh", HOOKS["Stop"]!, claude.pid!, { ADJUTANT_URL: `${url}/api/sessions/none` });
    expect(result).toMatchObject({ status: 0, stdout: "" });
  });
});

describe("one name for the session's hooks and its MCP connection", () => {
  it("names the connection after the session its hooks reported", async () => {
    await runHook("report.sh", HOOKS["SessionStart"]!, claude.pid!);
    const client = await connect(claude.pid!);
    expect(await whoami(client)).toBe(service.get(SESSION)?.agentId);
  });

  it("waits a moment for the hooks when the connection comes first", async () => {
    setTimeout(() => void runHook("report.sh", HOOKS["SessionStart"]!, claude.pid!), 300);
    const client = await connect(claude.pid!);
    expect(await whoami(client)).toBe(service.get(SESSION)?.agentId);
  });

  it("follows the session when the user clears the conversation in the same process", async () => {
    await runHook("report.sh", HOOKS["SessionStart"]!, claude.pid!);
    const client = await connect(claude.pid!);
    await runHook("report.sh", { ...HOOKS["SessionStart"], session_id: "after-clear", source: "clear" }, claude.pid!);
    expect(await whoami(client)).toBe(service.get("after-clear")?.agentId);
  });
});

describe("the waiter of an idle session", () => {
  beforeEach(async () => {
    await runHook("report.sh", HOOKS["SessionStart"]!, claude.pid!);
    await runHook("report.sh", HOOKS["Stop"]!, claude.pid!);
  });

  it("wakes the session with a message, exiting with 2", async () => {
    const waiter = startWaiter(claude.pid!);
    setTimeout(() => {
      messages.insertMessage({ agentId: "user", recipient: service.get(SESSION)!.agentId, role: "user", body: "Wake up" });
    }, 500);
    const { code, stderr } = await waiter;
    expect(code).toBe(2);
    expect(stderr).toContain("Wake up");
    expect(stderr).toContain("written in the Adjutant app");
  });

  it("ends when the session ends", async () => {
    const waiter = startWaiter(claude.pid!);
    setTimeout(() => void runHook("report.sh", HOOKS["SessionEnd"]!, claude.pid!), 500);
    expect(await waiter).toEqual({ code: 0, stderr: "" });
  });

  it("ends when the user writes a prompt in the session", async () => {
    const waiter = startWaiter(claude.pid!);
    setTimeout(() => void runHook("report.sh", HOOKS["UserPromptSubmit"]!, claude.pid!), 500);
    expect(await waiter).toEqual({ code: 0, stderr: "" });
  });

  it("ends when Claude Code's process is gone", async () => {
    const waiter = startWaiter(claude.pid!);
    setTimeout(() => claude.kill(), 500);
    expect(await waiter).toEqual({ code: 0, stderr: "" });
  });

  it("gives way to a newer waiter, so they don't pile up", async () => {
    const older = startWaiter(claude.pid!);
    await new Promise((resolve) => setTimeout(resolve, 300));
    const newer = startWaiter(claude.pid!);
    expect(await older).toEqual({ code: 0, stderr: "" });
    await runHook("report.sh", HOOKS["SessionEnd"]!, claude.pid!);
    expect((await newer).code).toBe(0);
  });
});
