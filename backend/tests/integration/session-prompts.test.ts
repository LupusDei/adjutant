/**
 * Permission prompts and questions, from the plugin's real hook scripts (`hooks/ask.sh`,
 * `hooks/report.sh`) over HTTP to the real routes, and answered through the REST API.
 *
 * What only Claude Code can do is played here: it starts the hook with its input on stdin
 * (tests/fixtures/claude-prompts.json, captured from a real run) and its own process id, and reads
 * what the hook prints. A `sleep` process stands in for Claude Code, so that the hook can see it end.
 */

import { spawn, type ChildProcess } from "node:child_process";
import { readFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";

import Database from "better-sqlite3";
import express from "express";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { claudeHooksRouter } from "../../src/routes/claude-hooks.js";
import { promptHooksRouter, promptsRouter } from "../../src/routes/session-prompts.js";
import { createClaudeSessionStore } from "../../src/services/claude-session-store.js";
import { createClaudeSessionService, setClaudeSessionService } from "../../src/services/claude-session-service.js";
import { runMigrations } from "../../src/services/database.js";
import { createMessageStore } from "../../src/services/message-store.js";
import { createSessionPromptStore } from "../../src/services/session-prompt-store.js";
import {
  createSessionPromptService,
  setSessionPromptService,
  type SessionPrompt,
  type SessionPromptService,
} from "../../src/services/session-prompt-service.js";

const HOOKS_DIR = join(__dirname, "../../../hooks");
const HOOKS = JSON.parse(readFileSync(join(__dirname, "../fixtures/claude-prompts.json"), "utf-8")) as Record<
  string,
  Record<string, unknown>
>;

let http: Server;
let url: string;
let db: Database.Database;
let prompts: SessionPromptService;
/** Stands in for the Claude Code process. */
let claude: ChildProcess;
/** Called as Adjutant tells the apps about a prompt, before the hook hears back. */
let onBroadcast: ((prompt: SessionPrompt) => void) | undefined;

interface HookRun {
  hook: ChildProcess;
  done: Promise<{ status: number | null; stdout: string; stderr: string }>;
}

/** Start a hook script the way Claude Code does, with its input on stdin. */
function startHook(script: string, input: Record<string, unknown>, env: Record<string, string> = {}): HookRun {
  const hook = spawn(join(HOOKS_DIR, script), [String(claude.pid)], { env: { ...process.env, ADJUTANT_URL: url, ...env } });
  let stdout = "";
  let stderr = "";
  hook.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString()));
  hook.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
  hook.stdin.end(JSON.stringify(input));
  return { hook, done: new Promise((resolve) => hook.on("close", (status) => { resolve({ status, stdout, stderr }); })) };
}

async function api<T>(path: string, init?: RequestInit): Promise<{ status: number; data: T }> {
  const response = await fetch(`${url}/api/prompts${path}`, {
    ...init,
    headers: { "Content-Type": "application/json" },
  });
  const body = (await response.json()) as { data: T };
  return { status: response.status, data: body.data };
}

/** The prompt once the hook has handed it over. */
async function pendingPrompt(): Promise<SessionPrompt> {
  for (let tries = 0; tries < 100; tries++) {
    const { data } = await api<SessionPrompt[]>("");
    if (data[0]) return data[0];
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
  throw new Error("the hook handed over no prompt");
}

beforeAll(async () => {
  const app = express()
    .use(express.json())
    .use("/hooks/claude/prompt", promptHooksRouter)
    .use("/hooks/claude", claudeHooksRouter)
    .use("/api/prompts", promptsRouter);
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
  const sessions = createClaudeSessionService({
    store: createClaudeSessionStore(db),
    messageStore: createMessageStore(db),
    projectAt: () => undefined,
  });
  setClaudeSessionService(sessions);
  prompts = createSessionPromptService({
    store: createSessionPromptStore(db),
    sessions,
    waitMs: 300,
    broadcast: (prompt) => onBroadcast?.(prompt),
  });
  setSessionPromptService(prompts);
  claude = spawn("sleep", ["60"]);
});

afterEach(() => {
  onBroadcast = undefined;
  claude.kill();
  setSessionPromptService(undefined);
  setClaudeSessionService(undefined);
  db.close();
});

afterAll(() => {
  http.closeAllConnections();
  http.close();
});

describe("a permission prompt", () => {
  it("prints the allow given in Adjutant as the hook's decision", async () => {
    const run = startHook("ask.sh", HOOKS["PermissionRequest:Bash"]!);
    const prompt = await pendingPrompt();
    expect(prompt).toMatchObject({ kind: "permission", summary: "touch made-by-mock.txt && ls" });

    const answered = await api<SessionPrompt>(`/${prompt.id}/answer`, { method: "POST", body: JSON.stringify({ choice: "allow" }) });
    expect(answered).toMatchObject({ status: 200, data: { status: "answered" } });

    const result = await run.done;
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({
      hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "allow" } },
    });
  });

  it("marks the prompt of a session that Adjutant started", async () => {
    const run = startHook("ask.sh", HOOKS["PermissionRequest:Bash"]!, { ADJUTANT_AGENT_ID: "nova" });

    expect(await pendingPrompt()).toMatchObject({ agentId: "nova", startedByAdjutant: true });
    run.hook.kill("SIGTERM");
    await run.done;
  });

  it("prints the suggestion picked in Adjutant as a permission update", async () => {
    const run = startHook("ask.sh", HOOKS["PermissionRequest:Bash"]!);
    const prompt = await pendingPrompt();

    await api(`/${prompt.id}/answer`, { method: "POST", body: JSON.stringify({ choice: "always", index: 0 }) });

    const output = JSON.parse((await run.done).stdout) as { hookSpecificOutput: { decision: unknown } };
    expect(output.hookSpecificOutput.decision).toEqual({
      behavior: "allow",
      updatedPermissions: [(HOOKS["PermissionRequest:Bash"]!["permission_suggestions"] as unknown[])[0]],
    });
  });

  it("goes quietly when the prompt was answered at the terminal", async () => {
    const run = startHook("ask.sh", HOOKS["PermissionRequest:Bash"]!);
    const prompt = await pendingPrompt();

    const report = startHook("report.sh", HOOKS["PostToolUse:Bash"]!);
    await report.done;

    expect(await run.done).toEqual({ status: 0, stdout: "", stderr: "" });
    expect(prompts.get(prompt.id)?.outcome).toBe("Answered elsewhere");
    const late = await api(`/${prompt.id}/answer`, { method: "POST", body: JSON.stringify({ choice: "allow" }) });
    expect(late.status).toBe(409);
  });

  it("goes when Claude Code stops it, and the prompt leaves Adjutant", async () => {
    const run = startHook("ask.sh", HOOKS["PermissionRequest:Bash"]!);
    const prompt = await pendingPrompt();

    const started = Date.now();
    run.hook.kill("SIGTERM");

    expect((await run.done).stdout).toBe("");
    expect(Date.now() - started).toBeLessThan(2000);
    expect(prompts.get(prompt.id)?.outcome).toBe("The session stopped asking");
    expect((await api<SessionPrompt[]>("")).data).toEqual([]);
  });

  it("goes when Claude Code stops it while it hands the prompt over", async () => {
    const run = startHook("ask.sh", HOOKS["PermissionRequest:Bash"]!);
    // Set before the hook can reach Adjutant, which answers it only after this code has run.
    let opened: SessionPrompt | undefined;
    onBroadcast = (prompt) => {
      if (opened) return;
      opened = prompt;
      run.hook.kill("SIGTERM");
    };

    expect((await run.done).stdout).toBe("");
    expect(opened).toBeDefined();
    expect(prompts.get(opened!.id)?.outcome).toBe("The session stopped asking");
  });

  it("goes when Claude Code's process is gone", async () => {
    const run = startHook("ask.sh", HOOKS["PermissionRequest:Bash"]!);
    const prompt = await pendingPrompt();

    claude.kill();

    expect((await run.done).stdout).toBe("");
    expect(prompts.get(prompt.id)?.status).toBe("resolved");
  });

  it("stays quiet and quick when Adjutant isn't running, so Claude Code asks as usual", async () => {
    const started = Date.now();
    const result = await startHook("ask.sh", HOOKS["PermissionRequest:Bash"]!, { ADJUTANT_URL: "http://127.0.0.1:9" }).done;

    expect(result).toEqual({ status: 0, stdout: "", stderr: "" });
    expect(Date.now() - started).toBeLessThan(4000);
  });

  it("gives up after the longest wait it was given", async () => {
    const result = await startHook("ask.sh", HOOKS["PermissionRequest:Bash"]!, { ADJUTANT_PROMPT_WAIT: "1" }).done;

    expect(result.stdout).toBe("");
    expect((await api<SessionPrompt[]>("")).data).toEqual([]);
  });
});

describe("a question", () => {
  it("prints the answer given in Adjutant as the input the tool runs with", async () => {
    const run = startHook("ask.sh", HOOKS["PermissionRequest:AskUserQuestion"]!);
    const prompt = await pendingPrompt();
    expect(prompt.questions[0]?.options.map((option) => option.label)).toEqual(["SQLite", "Postgres"]);

    await api(`/${prompt.id}/answer`, {
      method: "POST",
      body: JSON.stringify({ choice: "answer", answers: { "Which database should the shop use?": "Postgres" } }),
    });

    const output = JSON.parse((await run.done).stdout) as { hookSpecificOutput: { decision: unknown } };
    expect(output.hookSpecificOutput.decision).toEqual({
      behavior: "allow",
      updatedInput: (HOOKS["PostToolUse:AskUserQuestion"]!["tool_input"] as Record<string, unknown>),
    });
  });

  it("refuses an answer that doesn't fit, and keeps waiting", async () => {
    const run = startHook("ask.sh", HOOKS["PermissionRequest:AskUserQuestion"]!);
    const prompt = await pendingPrompt();

    const wrong = await api(`/${prompt.id}/answer`, { method: "POST", body: JSON.stringify({ choice: "allow" }) });
    const malformed = await api(`/${prompt.id}/answer`, { method: "POST", body: JSON.stringify({ choice: "maybe" }) });

    expect([wrong.status, malformed.status]).toEqual([400, 400]);
    expect(prompts.get(prompt.id)?.status).toBe("pending");
    run.hook.kill("SIGTERM");
    await run.done;
  });
});

describe("the hook endpoint", () => {
  it("leaves a request it can't use to Claude Code", async () => {
    const response = await fetch(`${url}/hooks/claude/prompt`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ hook_event_name: "PermissionRequest" }),
    });
    expect(response.status).toBe(204);
  });

  it("says an unknown prompt is gone", async () => {
    const response = await fetch(`${url}/hooks/claude/prompt/nope/wait`, { method: "POST" });
    expect(response.status).toBe(410);
  });
});
