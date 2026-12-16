/**
 * Permission prompts and questions of Claude Code sessions, answered in Adjutant.
 *
 * The hook inputs come from tests/fixtures/claude-prompts.json: captured from a real Claude Code
 * run, except one example from the documentation, as the file says. The stores are real, on an
 * in-memory database.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createClaudeSessionStore } from "../../src/services/claude-session-store.js";
import { createClaudeSessionService, type ClaudeSessionService, type HookInput } from "../../src/services/claude-session-service.js";
import { runMigrations } from "../../src/services/database.js";
import { createMessageStore } from "../../src/services/message-store.js";
import { createSessionPromptStore } from "../../src/services/session-prompt-store.js";
import {
  createSessionPromptService,
  pushText,
  PromptAnswerError,
  type PermissionRequestInput,
  type PushText,
  type SessionPrompt,
  type SessionPromptService,
} from "../../src/services/session-prompt-service.js";

type Fixture = PermissionRequestInput & { tool_input: Record<string, unknown> };
const HOOKS = JSON.parse(readFileSync(join(__dirname, "../fixtures/claude-prompts.json"), "utf-8")) as Record<string, Fixture>;
const fixture = (name: string, changes: Partial<Fixture> = {}): Fixture => ({ ...structuredClone(HOOKS[name]!), ...changes });
const SESSION = HOOKS["PermissionRequest:Bash"]!.session_id;
const PROJECT = { projectId: "p-shop", projectName: "Shop" };
const PID = 4242;

let db: Database.Database;
let sessions: ClaudeSessionService;
let service: SessionPromptService;
let broadcasts: SessionPrompt[];
let pushes: { prompt: SessionPrompt; text: PushText }[];
let clock: number;

function build(options: { pushDelayMs?: number } = {}): SessionPromptService {
  return createSessionPromptService({
    store: createSessionPromptStore(db),
    sessions,
    projectName: (id) => (id === PROJECT.projectId ? PROJECT.projectName : undefined),
    broadcast: (prompt) => broadcasts.push(prompt),
    push: (prompt, text) => pushes.push({ prompt, text }),
    now: () => clock,
    waitMs: 200,
    staleMs: 60_000,
    pushDelayMs: options.pushDelayMs ?? 10_000,
  });
}

function open(name: string, context: { agentName?: string } = {}): SessionPrompt {
  const prompt = service.open(fixture(name), { pid: PID, ...context });
  if (!prompt) throw new Error(`${name} was not taken`);
  return prompt;
}

beforeEach(() => {
  db = new Database(":memory:");
  runMigrations(db);
  clock = Date.parse("2026-12-16T22:00:00.000Z");
  sessions = createClaudeSessionService({
    store: createClaudeSessionStore(db),
    messageStore: createMessageStore(db),
    projectAt: (folder) => (folder.startsWith("/Users/dev/code/shop") ? PROJECT : undefined),
    isAlive: (pid) => pid === PID,
    now: () => clock,
  });
  broadcasts = [];
  pushes = [];
  service = build();
});

afterEach(() => {
  vi.useRealTimers();
  db.close();
});

describe("a permission prompt", () => {
  it("should show what the session wants to do, and the choices Claude Code offers", () => {
    const prompt = open("PermissionRequest:Bash");

    expect(prompt).toMatchObject({
      sessionId: SESSION,
      projectId: "p-shop",
      projectName: "Shop",
      kind: "permission",
      toolName: "Bash",
      summary: "touch made-by-mock.txt && ls",
      description: "Create a file and list the folder",
      questions: [],
      permissionMode: "default",
      startedByAdjutant: false,
      status: "pending",
    });
    expect(prompt.always.map((choice) => choice.label)).toEqual([
      "Always allow access to /Users/dev/code/shop for this session",
      "Accept edits from now on",
    ]);
    expect(prompt.agentId).toBe(sessions.get(SESSION)?.agentId);
    expect(service.listPending().map((p) => p.id)).toEqual([prompt.id]);
    expect(broadcasts.map((p) => p.status)).toEqual(["pending"]);
  });

  it("should mark the session as waiting for the user", () => {
    open("PermissionRequest:Bash");

    expect(sessions.get(SESSION)?.status).toBe("waiting");
  });

  it("should give the hook an allow when the user allows it", async () => {
    const prompt = open("PermissionRequest:Bash");

    const answered = service.answer(prompt.id, { choice: "allow" });

    expect(answered).toMatchObject({ status: "answered", outcome: "Allowed in Adjutant", always: [] });
    expect(await service.waitForAnswer(prompt.id)).toEqual({
      kind: "answer",
      output: { hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "allow" } } },
    });
    expect(service.listPending()).toEqual([]);
  });

  it("should hand the answer to a hook that is already waiting for it", async () => {
    const prompt = open("PermissionRequest:Bash");
    const waiting = service.waitForAnswer(prompt.id);

    service.answer(prompt.id, { choice: "deny", message: "use the tests folder" });

    expect(await waiting).toEqual({
      kind: "answer",
      output: {
        hookSpecificOutput: {
          hookEventName: "PermissionRequest",
          decision: { behavior: "deny", message: "The user denied this in Adjutant. They said: use the tests folder" },
        },
      },
    });
  });

  it("should give the answer only once, and keep no decision afterwards", async () => {
    const prompt = open("PermissionRequest:Bash");
    service.answer(prompt.id, { choice: "allow" });

    expect((await service.waitForAnswer(prompt.id)).kind).toBe("answer");
    expect(await service.waitForAnswer(prompt.id)).toEqual({ kind: "gone" });
    const row = db.prepare("SELECT decision, suggestions FROM session_prompts").get();
    expect(row).toEqual({ decision: null, suggestions: null });
  });

  it("should tell a waiting hook to ask again when nothing came", async () => {
    const prompt = open("PermissionRequest:Bash");

    expect(await service.waitForAnswer(prompt.id)).toEqual({ kind: "none" });
  });

  it("should send back the suggestion the user picked as a permission update", async () => {
    const prompt = open("PermissionRequest:Bash");

    expect(service.answer(prompt.id, { choice: "always", index: 1 }).outcome).toBe(
      "Allowed in Adjutant: Accept edits from now on",
    );
    expect(await service.waitForAnswer(prompt.id)).toEqual({
      kind: "answer",
      output: {
        hookSpecificOutput: {
          hookEventName: "PermissionRequest",
          decision: { behavior: "allow", updatedPermissions: [{ type: "setMode", mode: "acceptEdits", destination: "session" }] },
        },
      },
    });
  });

  it("should name an allow rule the way Claude Code writes it", async () => {
    const prompt = open("PermissionRequest:documented");

    expect(prompt.always.map((choice) => choice.label)).toEqual([
      "Always allow Bash(rm -rf node_modules) in this project, for you",
    ]);
    service.answer(prompt.id, { choice: "always", index: 0 });
    expect(await service.waitForAnswer(prompt.id)).toMatchObject({
      output: { hookSpecificOutput: { decision: { updatedPermissions: HOOKS["PermissionRequest:documented"]!.permission_suggestions } } },
    });
  });

  it("should refuse a choice it didn't offer", () => {
    const prompt = open("PermissionRequest:Bash");

    expect(() => service.answer(prompt.id, { choice: "always", index: 2 })).toThrow(PromptAnswerError);
    expect(() => service.answer(prompt.id, { choice: "answer", answers: {} })).toThrow(PromptAnswerError);
    expect(service.get(prompt.id)?.status).toBe("pending");
  });

  it("should refuse a second answer", () => {
    const prompt = open("PermissionRequest:Bash");
    service.answer(prompt.id, { choice: "allow" });

    expect(() => service.answer(prompt.id, { choice: "deny" })).toThrow(/settled already: Allowed in Adjutant/);
  });

  it("should leave leaving plan mode to Claude Code, which needs more than an allow", () => {
    const input = fixture("PermissionRequest:Bash", { tool_name: "ExitPlanMode", tool_input: { plan: "1. do it" } });

    expect(service.open(input, { pid: PID })).toBeUndefined();
  });

  it("should keep no secret from the command", () => {
    const input = fixture("PermissionRequest:Bash", {
      tool_input: {
        command: 'curl -H "Authorization: Bearer abcdef1234567890" "https://admin:hunter2@api.example.com/?api_key=k123456789" && PGPASSWORD=s3cret psql',
        description: "Call the API",
      },
    });

    const prompt = service.open(input, { pid: PID });

    expect(prompt?.summary).toBe(
      'curl -H "Authorization: Bearer •••" "https://admin:•••@api.example.com/?api_key=•••" && PGPASSWORD=••• psql',
    );
    const stored = JSON.stringify(db.prepare("SELECT * FROM session_prompts").all());
    for (const secret of ["abcdef1234567890", "hunter2", "k123456789", "s3cret"]) expect(stored).not.toContain(secret);
  });
});

describe("a question", () => {
  it("should show the question and its options", () => {
    const prompt = open("PermissionRequest:AskUserQuestion");

    expect(prompt).toMatchObject({
      kind: "question",
      toolName: "AskUserQuestion",
      summary: "Which database should the shop use?",
      always: [],
      questions: [
        {
          question: "Which database should the shop use?",
          header: "Database",
          options: [
            { label: "SQLite", description: "One file, nothing to run" },
            { label: "Postgres", description: "A server, for more users" },
          ],
          multiSelect: false,
        },
      ],
    });
  });

  it("should answer it with the input Claude Code runs the tool with", async () => {
    const prompt = open("PermissionRequest:AskUserQuestion");

    service.answer(prompt.id, { choice: "answer", answers: { "Which database should the shop use?": "Postgres" } });

    // What Claude Code reported running after the captured hook answered the same way.
    const ran = HOOKS["PostToolUse:AskUserQuestion"]!.tool_input;
    expect(await service.waitForAnswer(prompt.id)).toEqual({
      kind: "answer",
      output: { hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "allow", updatedInput: ran } } },
    });
    expect(service.get(prompt.id)?.outcome).toBe("Answered in Adjutant: Postgres");
  });

  it("should take a text of the user's own", async () => {
    const prompt = open("PermissionRequest:AskUserQuestion");

    service.answer(prompt.id, { choice: "answer", answers: { "Which database should the shop use?": "Whatever is cheapest" } });

    expect(await service.waitForAnswer(prompt.id)).toMatchObject({
      output: { hookSpecificOutput: { decision: { updatedInput: { answers: { "Which database should the shop use?": "Whatever is cheapest" } } } } },
    });
  });

  it("should join the labels of a multi-select answer with commas", async () => {
    const input = fixture("PermissionRequest:AskUserQuestion");
    const question = (input.tool_input["questions"] as Record<string, unknown>[])[0]!;
    question["multiSelect"] = true;
    const prompt = service.open(input, { pid: PID })!;

    service.answer(prompt.id, { choice: "answer", answers: { [question["question"] as string]: ["SQLite", "Postgres"] } });

    expect(await service.waitForAnswer(prompt.id)).toMatchObject({
      output: { hookSpecificOutput: { decision: { updatedInput: { answers: { "Which database should the shop use?": "SQLite, Postgres" } } } } },
    });
  });

  it("should refuse answers that leave a question out, or pick two where one is asked", () => {
    const prompt = open("PermissionRequest:AskUserQuestion");

    expect(() => service.answer(prompt.id, { choice: "answer", answers: {} })).toThrow(/has no answer/);
    expect(() =>
      service.answer(prompt.id, { choice: "answer", answers: { "Which database should the shop use?": ["SQLite", "Postgres"] } }),
    ).toThrow(/takes one answer/);
    expect(() => service.answer(prompt.id, { choice: "allow" })).toThrow(PromptAnswerError);
  });

  it("should tell Claude when the user skips it", async () => {
    const prompt = open("PermissionRequest:AskUserQuestion:bypassPermissions");

    expect(service.answer(prompt.id, { choice: "deny" }).outcome).toBe("Skipped in Adjutant");
    expect(await service.waitForAnswer(prompt.id)).toMatchObject({
      output: { hookSpecificOutput: { decision: { behavior: "deny", message: "The user chose not to answer this in Adjutant." } } },
    });
  });
});

describe("a prompt answered elsewhere", () => {
  it("should be settled when the session reports that the same call ran", async () => {
    const prompt = open("PermissionRequest:Bash");
    const waiting = service.waitForAnswer(prompt.id);

    service.observe(fixture("PostToolUse:Bash"));

    expect(await waiting).toEqual({ kind: "gone" });
    expect(service.get(prompt.id)).toMatchObject({ status: "resolved", outcome: "Answered elsewhere", always: [] });
    expect(broadcasts.at(-1)?.status).toBe("resolved");
  });

  it("should recognize an answered question by its questions", () => {
    const prompt = open("PermissionRequest:AskUserQuestion");

    service.observe(fixture("PostToolUse:AskUserQuestion"));

    expect(service.get(prompt.id)?.outcome).toBe("Answered elsewhere");
  });

  it("should stay when another call ran", () => {
    const prompt = open("PermissionRequest:Bash");

    service.observe(fixture("PostToolUse:Bash", { tool_input: { command: "ls" } }));

    expect(service.get(prompt.id)?.status).toBe("pending");
  });

  it.each([
    ["Stop", "The session went on without it"],
    ["UserPromptSubmit", "The session went on without it"],
    ["SessionEnd", "The session ended"],
  ])("should be settled at %s", (event, outcome) => {
    const prompt = open("PermissionRequest:Bash");
    const question = open("PermissionRequest:AskUserQuestion");

    service.observe({ session_id: SESSION, hook_event_name: event } as HookInput);

    expect([service.get(prompt.id)?.outcome, service.get(question.id)?.outcome]).toEqual([outcome, outcome]);
  });

  it("should leave the prompts of other sessions alone", () => {
    const prompt = open("PermissionRequest:Bash");

    service.observe({ session_id: "another", hook_event_name: "Stop" });

    expect(service.get(prompt.id)?.status).toBe("pending");
  });

  it("should be settled when the hook is stopped", () => {
    const prompt = open("PermissionRequest:Bash");

    service.withdraw(prompt.id);

    expect(service.get(prompt.id)).toMatchObject({ status: "resolved", outcome: "The session stopped asking" });
  });

  it("should be settled when its hook stops asking for the answer", async () => {
    const prompt = open("PermissionRequest:Bash");
    await service.waitForAnswer(prompt.id);

    clock += 59_000;
    expect(service.sweep()).toBe(0);
    clock += 2_000;
    expect(service.sweep()).toBe(1);
    expect(service.get(prompt.id)?.outcome).toBe("The session stopped asking");
  });

  it("should stay while its hook waits for the answer", () => {
    const prompt = open("PermissionRequest:Bash");
    void service.waitForAnswer(prompt.id);

    clock += 120_000;

    expect(service.sweep()).toBe(0);
    service.withdraw(prompt.id);
  });

  it("should be settled when its session ended", () => {
    const prompt = open("PermissionRequest:Bash");

    sessions.handleHook({ session_id: SESSION, hook_event_name: "SessionEnd" }, { pid: PID });
    service.sweep();

    expect(service.get(prompt.id)?.outcome).toBe("The session ended");
  });

  it("should not take an answer from Adjutant any more", () => {
    const prompt = open("PermissionRequest:Bash");
    service.observe(fixture("PostToolUse:Bash"));

    expect(() => service.answer(prompt.id, { choice: "allow" })).toThrow(/settled already: Answered elsewhere/);
  });
});

describe("the push to the phone", () => {
  it("should go at once for a session that Adjutant started, which nobody watches", () => {
    open("PermissionRequest:Bash", { agentName: "nova" });

    expect(pushes.map(({ text }) => text)).toEqual([
      { title: "nova wants to run touch made-by-mock.txt && ls", body: "Create a file and list the folder (Shop)" },
    ]);
  });

  it("should wait a little for other sessions, and stay away if the prompt was answered at the Mac", () => {
    vi.useFakeTimers();
    service = build();
    const answeredThere = open("PermissionRequest:Bash");
    service.observe(fixture("PostToolUse:Bash"));
    open("PermissionRequest:AskUserQuestion");

    vi.advanceTimersByTime(10_000);

    expect(answeredThere.status).toBe("pending");
    expect(pushes.map(({ prompt }) => prompt.kind)).toEqual(["question"]);
    expect(pushes[0]?.text).toEqual({
      title: `${sessions.get(SESSION)?.agentId ?? ""} asks: Which database should the shop use?`,
      body: "SQLite / Postgres (Shop)",
    });
  });

  it("should say what other tools want", () => {
    const prompt = service.open(
      fixture("PermissionRequest:Bash", { tool_name: "mcp__github__get_issue", tool_input: { issue: 7 } }),
      { pid: PID, agentName: "nova" },
    )!;

    expect(prompt.toolLabel).toBe("github: get_issue");
    expect(pushText(prompt).title).toBe('nova wants to use github: get_issue: {"issue":7}');
  });
});
