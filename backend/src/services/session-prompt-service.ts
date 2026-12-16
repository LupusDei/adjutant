/**
 * Permission prompts and questions of Claude Code sessions, answered in Adjutant.
 *
 * When a session is about to ask the user for permission to use a tool, or asks a question with
 * options (the AskUserQuestion tool, which goes through the same permission step), the plugin's
 * PermissionRequest hook (`hooks/ask.sh`) hands it to `open()` and waits for the answer with
 * `waitForAnswer()`. The apps list what is pending and answer it here; the answer goes back to the
 * hook, which prints it as its decision for Claude Code.
 *
 * Claude Code shows its own dialog at the same time, in the terminal and, with Remote Control, in
 * the Claude app. Whichever answers first decides. (Checked with Claude Code 2.1.329: the dialog is
 * on screen while the hook runs, the hook's answer closes it, and an answer in the dialog lets the
 * session go on while the hook still waits.) So a prompt answered elsewhere has to be noticed: the
 * session's next reports settle it. PostToolUse of the same call means it was allowed, and a Stop,
 * a new prompt from the user or the end of the session mean the session went on without it. A hook
 * that Claude Code stopped tells `withdraw()`, and a hook that stopped asking for its answer is
 * noticed by `sweep()`.
 *
 * A session that Adjutant started has nobody at its terminal, so its prompts are pushed to the
 * phone at once. For other sessions the push waits a little, since the user may be at the Mac and
 * answer there.
 */

import { randomUUID } from "node:crypto";

import type { ClaudeSession, HookContext, HookInput } from "./claude-session-service.js";
import type { SessionPromptKind, SessionPromptRecord, SessionPromptStatus, SessionPromptStore } from "./session-prompt-store.js";
import { describe, inputKey, summarize, suggestionLabel, toolLabel, type PermissionUpdate } from "./session-prompt-text.js";

/** Claude Code's PermissionRequest hook input. Only the fields used here. */
export interface PermissionRequestInput extends HookInput {
  tool_name?: string | undefined;
  tool_input?: Record<string, unknown> | undefined;
  permission_suggestions?: unknown;
  permission_mode?: string | undefined;
}

export interface PromptOption {
  label: string;
  description: string | null;
}

export interface PromptQuestion {
  question: string;
  header: string | null;
  options: PromptOption[];
  multiSelect: boolean;
}

/** An "always" choice: one of the permission updates Claude Code suggested. */
export interface PromptChoice {
  /** What to send back to pick it. */
  index: number;
  label: string;
}

/** A prompt as the apps see it. */
export interface SessionPrompt {
  id: string;
  sessionId: string;
  agentId: string;
  projectId: string | null;
  projectName: string | null;
  /** `permission`: allow a tool call. `question`: pick options (AskUserQuestion). */
  kind: SessionPromptKind;
  toolName: string;
  /** "Bash", or "github: get_issue" for an MCP tool. */
  toolLabel: string;
  /** What the call would do, shortened and without secrets: the command, the file, the URL. */
  summary: string;
  /** What Claude says the call is for. */
  description: string | null;
  /** The questions, for `question`. */
  questions: PromptQuestion[];
  /** The "always" choices Claude Code offers, for `permission`. */
  always: PromptChoice[];
  /** The session's permission mode when it asked. */
  permissionMode: string | null;
  /** Whether Adjutant started the session, so nobody sits at its terminal. */
  startedByAdjutant: boolean;
  /** pending: waits for an answer. answered: answered in Adjutant. resolved: settled elsewhere. */
  status: SessionPromptStatus;
  /** How it was settled, in words: "Allowed in Adjutant", "Answered elsewhere", … */
  outcome: string | null;
  createdAt: string;
  resolvedAt: string | null;
}

/** An answer from the apps. */
export type PromptAnswer =
  | { choice: "allow" }
  | { choice: "deny"; message?: string | undefined }
  | { choice: "always"; index: number }
  /** For a question: question text → the chosen label(s), or a text of the user's own. */
  | { choice: "answer"; answers: Record<string, string | string[]> };

export type PromptWaitOutcome =
  /** Print this as the hook's output. */
  | { kind: "answer"; output: unknown }
  /** Nothing yet: ask again. */
  | { kind: "none" }
  /** Settled elsewhere, or unknown: stop waiting and print nothing. */
  | { kind: "gone" };

export class PromptAnswerError extends Error {
  constructor(
    readonly code: "not_found" | "not_pending" | "invalid",
    message: string,
  ) {
    super(message);
  }
}

export interface PushText {
  title: string;
  body: string;
}

export interface SessionPromptServiceDeps {
  store: SessionPromptStore;
  /** Records the hook as a report of the session, and gives the session. */
  sessions: {
    handleHook(input: HookInput, context: HookContext): unknown;
    get(id: string): ClaudeSession | undefined;
  };
  projectName?: ((projectId: string) => string | undefined) | undefined;
  /** Tell the apps that a prompt came, or was settled. */
  broadcast?: ((prompt: SessionPrompt) => void) | undefined;
  /** Send a push notification to the user's phone. */
  push?: ((prompt: SessionPrompt, text: PushText) => void) | undefined;
  now?: (() => number) | undefined;
  /** How long one wait request is held before it is answered with "nothing yet". */
  waitMs?: number | undefined;
  /** A prompt whose hook hasn't asked for its answer for this long has been given up. */
  staleMs?: number | undefined;
  /** How long the push waits for a session that the user may be sitting at. */
  pushDelayMs?: number | undefined;
}

export interface SessionPromptService {
  /** A PermissionRequest hook hands over its input. Undefined when Adjutant doesn't take it. */
  open(input: PermissionRequestInput, context: HookContext): SessionPrompt | undefined;
  /** Hold the hook until the prompt is answered, settled elsewhere, or the wait runs out. */
  waitForAnswer(id: string, signal?: AbortSignal): Promise<PromptWaitOutcome>;
  /** The hook ends without an answer, because Claude Code stopped it. */
  withdraw(id: string): void;
  /** Another hook of a session reported: settle what it shows was answered elsewhere. */
  observe(input: HookInput & { tool_name?: unknown; tool_input?: unknown }): void;
  answer(id: string, answer: PromptAnswer): SessionPrompt;
  get(id: string): SessionPrompt | undefined;
  /** Prompts that wait for an answer, oldest first. */
  listPending(): SessionPrompt[];
  /** Settle prompts whose hook is gone, or whose session ended. Returns how many. */
  sweep(): number;
}

/** Tools that need more than "allow" to go on, which Adjutant can't give: left to Claude Code. */
const NOT_TAKEN = new Set(["ExitPlanMode"]);

const KEPT_DAYS = 7;

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function toQuestions(input: Record<string, unknown> | null): PromptQuestion[] {
  const questions = input?.["questions"];
  if (!Array.isArray(questions)) return [];
  return questions.filter(isObject).map((question) => ({
    question: typeof question["question"] === "string" ? question["question"] : "",
    header: typeof question["header"] === "string" ? question["header"] : null,
    options: (Array.isArray(question["options"]) ? question["options"] : []).filter(isObject).map((option) => ({
      label: typeof option["label"] === "string" ? option["label"] : "",
      description: typeof option["description"] === "string" ? option["description"] : null,
    })),
    multiSelect: question["multiSelect"] === true,
  }));
}

function parseJson(text: string | null): unknown {
  if (text === null) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function suggestionsOf(record: SessionPromptRecord): PermissionUpdate[] {
  const parsed = parseJson(record.suggestions);
  // Stored by open() from entries checked to be objects with a string `type`.
  return Array.isArray(parsed) ? (parsed as PermissionUpdate[]) : [];
}

function hookOutput(decision: Record<string, unknown>): unknown {
  return { hookSpecificOutput: { hookEventName: "PermissionRequest", decision } };
}

/** The push notification for a prompt. */
export function pushText(prompt: SessionPrompt): PushText {
  const where = prompt.projectName !== null ? ` (${prompt.projectName})` : "";
  if (prompt.kind === "question") {
    const first = prompt.questions[0];
    const options = first?.options.map((option) => option.label).join(" / ") ?? "";
    return {
      title: `${prompt.agentId} asks: ${first?.question ?? "a question"}`,
      body: `${options}${where}`.trim(),
    };
  }
  const verb =
    prompt.toolName === "Bash" || prompt.toolName === "PowerShell"
      ? "wants to run"
      : ["Edit", "MultiEdit", "Write", "NotebookEdit"].includes(prompt.toolName)
        ? "wants to change"
        : prompt.toolName === "WebFetch"
          ? "wants to open"
          : `wants to use ${prompt.toolLabel}:`;
  return {
    title: `${prompt.agentId} ${verb} ${prompt.summary}`.slice(0, 180),
    body: `${prompt.description ?? "Allow or deny it in Adjutant"}${where}`,
  };
}

export function createSessionPromptService(deps: SessionPromptServiceDeps): SessionPromptService {
  const { store, sessions } = deps;
  const now = deps.now ?? Date.now;
  const waitMs = deps.waitMs ?? 50_000;
  const staleMs = deps.staleMs ?? 3 * 60_000;
  const pushDelayMs = deps.pushDelayMs ?? 10_000;
  const startedAt = now();

  /** The hook waiting for each prompt's answer. */
  const waiters = new Map<string, (outcome: PromptWaitOutcome) => void>();
  /** When each prompt's hook last asked for its answer. */
  const lastAsked = new Map<string, number>();
  const pushTimers = new Map<string, ReturnType<typeof setTimeout>>();

  function toPrompt(record: SessionPromptRecord): SessionPrompt {
    return {
      id: record.id,
      sessionId: record.sessionId,
      agentId: record.agentId,
      projectId: record.projectId,
      projectName: (record.projectId !== null ? deps.projectName?.(record.projectId) : undefined) ?? null,
      kind: record.kind,
      toolName: record.toolName,
      toolLabel: toolLabel(record.toolName),
      summary: record.summary,
      description: record.description,
      questions: record.kind === "question" ? toQuestions(parseJson(record.questionInput) as Record<string, unknown> | null) : [],
      always:
        record.status === "pending"
          ? suggestionsOf(record).map((update, index) => ({ index, label: suggestionLabel(update) }))
          : [],
      permissionMode: record.permissionMode,
      startedByAdjutant: record.startedByAdjutant,
      status: record.status,
      outcome: record.outcome,
      createdAt: record.createdAt,
      resolvedAt: record.resolvedAt,
    };
  }

  function save(record: SessionPromptRecord): void {
    store.save(record);
    deps.broadcast?.(toPrompt(record));
  }

  function forget(id: string): void {
    lastAsked.delete(id);
    const timer = pushTimers.get(id);
    if (timer !== undefined) clearTimeout(timer);
    pushTimers.delete(id);
  }

  /** Settled without an answer from Adjutant. */
  function resolve(record: SessionPromptRecord, outcome: string): void {
    if (record.status !== "pending") return;
    save({
      ...record,
      status: "resolved",
      outcome,
      suggestions: null,
      decision: null,
      resolvedAt: new Date(now()).toISOString(),
    });
    forget(record.id);
    waiters.get(record.id)?.({ kind: "gone" });
  }

  function schedulePush(prompt: SessionPrompt): void {
    const push = deps.push;
    if (!push) return;
    const send = (): void => {
      pushTimers.delete(prompt.id);
      const latest = store.get(prompt.id);
      if (latest?.status === "pending") push(toPrompt(latest), pushText(toPrompt(latest)));
    };
    if (prompt.startedByAdjutant || pushDelayMs <= 0) {
      send();
      return;
    }
    const timer = setTimeout(send, pushDelayMs);
    timer.unref?.();
    pushTimers.set(prompt.id, timer);
  }

  function open(input: PermissionRequestInput, context: HookContext): SessionPrompt | undefined {
    const toolName = input.tool_name;
    const toolInput = isObject(input.tool_input) ? input.tool_input : {};
    if (typeof toolName !== "string" || toolName === "" || NOT_TAKEN.has(toolName)) return undefined;

    sessions.handleHook(input, context);
    const session = sessions.get(input.session_id);
    if (!session) return undefined;

    const kind: SessionPromptKind = toolName === "AskUserQuestion" ? "question" : "permission";
    if (kind === "question" && toQuestions(toolInput).length === 0) return undefined;
    const suggestions = Array.isArray(input.permission_suggestions)
      ? input.permission_suggestions.filter((entry) => isObject(entry) && typeof entry["type"] === "string")
      : [];

    const record: SessionPromptRecord = {
      id: randomUUID(),
      sessionId: session.id,
      agentId: session.agentId,
      projectId: session.projectId,
      kind,
      toolName,
      summary: kind === "question" ? (toQuestions(toolInput)[0]?.question ?? "") : summarize(toolName, toolInput),
      description: kind === "question" ? null : describe(toolInput),
      inputKey: inputKey(toolName, toolInput),
      questionInput: kind === "question" ? JSON.stringify(toolInput) : null,
      suggestions: kind === "permission" && suggestions.length > 0 ? JSON.stringify(suggestions) : null,
      permissionMode: typeof input.permission_mode === "string" ? input.permission_mode : null,
      startedByAdjutant: context.agentName !== undefined,
      status: "pending",
      outcome: null,
      decision: null,
      createdAt: new Date(now()).toISOString(),
      resolvedAt: null,
    };
    save(record);
    lastAsked.set(record.id, now());
    const prompt = toPrompt(record);
    schedulePush(prompt);
    return prompt;
  }

  /** Hand the stored answer to the hook, and keep no more of it than needed. */
  function deliver(record: SessionPromptRecord): PromptWaitOutcome {
    const output = parseJson(record.decision);
    store.save({ ...record, decision: null });
    return output !== null ? { kind: "answer", output } : { kind: "gone" };
  }

  function waitForAnswer(id: string, signal?: AbortSignal): Promise<PromptWaitOutcome> {
    const record = store.get(id);
    if (!record) return Promise.resolve({ kind: "gone" });
    lastAsked.set(id, now());
    if (record.status === "answered" && record.decision !== null) return Promise.resolve(deliver(record));
    if (record.status !== "pending") return Promise.resolve({ kind: "gone" });

    // A hook that asks again replaces its earlier request.
    waiters.get(id)?.({ kind: "none" });

    return new Promise((done) => {
      const finish = (outcome: PromptWaitOutcome): void => {
        clearTimeout(timeout);
        signal?.removeEventListener("abort", onAbort);
        if (waiters.get(id) === finish) waiters.delete(id);
        lastAsked.set(id, now());
        done(outcome);
      };
      const onAbort = (): void => {
        finish({ kind: "none" });
      };
      const timeout = setTimeout(() => {
        finish({ kind: "none" });
      }, waitMs);
      signal?.addEventListener("abort", onAbort);
      waiters.set(id, finish);
    });
  }

  function withdraw(id: string): void {
    const record = store.get(id);
    if (record) resolve(record, "The session stopped asking");
  }

  function observe(input: HookInput & { tool_name?: unknown; tool_input?: unknown }): void {
    const pending = store.listPendingFor(input.session_id);
    if (pending.length === 0) return;
    switch (input.hook_event_name) {
      case "PostToolUse":
      case "PostToolUseFailure": {
        if (typeof input.tool_name !== "string") return;
        const key = inputKey(input.tool_name, isObject(input.tool_input) ? input.tool_input : {});
        const same = pending.find((record) => record.inputKey === key);
        if (same) resolve(same, "Answered elsewhere");
        return;
      }
      case "Stop":
      case "StopFailure":
      case "UserPromptSubmit":
        for (const record of pending) resolve(record, "The session went on without it");
        return;
      case "SessionEnd":
        for (const record of pending) resolve(record, "The session ended");
        return;
      default:
    }
  }

  function decide(record: SessionPromptRecord, answer: PromptAnswer): { decision: Record<string, unknown>; outcome: string } {
    switch (answer.choice) {
      case "allow":
        if (record.kind === "question") throw new PromptAnswerError("invalid", "A question needs answers, not allow");
        return { decision: { behavior: "allow" }, outcome: "Allowed in Adjutant" };
      case "deny": {
        const reason = answer.message?.trim();
        const message =
          record.kind === "question"
            ? "The user chose not to answer this in Adjutant."
            : `The user denied this in Adjutant.${reason ? ` They said: ${reason}` : ""}`;
        return {
          decision: { behavior: "deny", message },
          outcome: record.kind === "question" ? "Skipped in Adjutant" : "Denied in Adjutant",
        };
      }
      case "always": {
        const update = suggestionsOf(record)[answer.index];
        if (record.kind !== "permission" || update === undefined) {
          throw new PromptAnswerError("invalid", "There is no such choice for this prompt");
        }
        return {
          decision: { behavior: "allow", updatedPermissions: [update] },
          outcome: `Allowed in Adjutant: ${suggestionLabel(update)}`,
        };
      }
      case "answer": {
        const input = parseJson(record.questionInput);
        if (record.kind !== "question" || !isObject(input)) {
          throw new PromptAnswerError("invalid", "Only a question takes answers");
        }
        const answers: Record<string, string> = {};
        for (const question of toQuestions(input)) {
          const given = answer.answers[question.question];
          const labels = (Array.isArray(given) ? given : given !== undefined ? [given] : [])
            .map((label) => label.trim())
            .filter((label) => label !== "");
          if (labels.length === 0) {
            throw new PromptAnswerError("invalid", `"${question.question}" has no answer`);
          }
          if (!question.multiSelect && labels.length > 1) {
            throw new PromptAnswerError("invalid", `"${question.question}" takes one answer`);
          }
          // Claude Code joins the labels of a multi-select answer with commas.
          answers[question.question] = labels.join(", ");
        }
        return {
          decision: { behavior: "allow", updatedInput: { ...input, answers } },
          outcome: `Answered in Adjutant: ${Object.values(answers).join("; ")}`,
        };
      }
    }
  }

  function answer(id: string, given: PromptAnswer): SessionPrompt {
    const record = store.get(id);
    if (!record) throw new PromptAnswerError("not_found", "No such prompt");
    if (record.status !== "pending") {
      throw new PromptAnswerError("not_pending", `This was settled already: ${record.outcome ?? record.status}`);
    }
    const { decision, outcome } = decide(record, given);
    const answered: SessionPromptRecord = {
      ...record,
      status: "answered",
      outcome,
      suggestions: null,
      decision: JSON.stringify(hookOutput(decision)),
      resolvedAt: new Date(now()).toISOString(),
    };
    save(answered);
    forget(id);
    const waiter = waiters.get(id);
    if (waiter) waiter(deliver(answered));
    return toPrompt(answered);
  }

  function sweep(): number {
    let settled = 0;
    const at = now();
    for (const record of store.listPending()) {
      const session = sessions.get(record.sessionId);
      if (session === undefined || session.status === "ended") {
        resolve(record, "The session ended");
        settled++;
        continue;
      }
      if (waiters.has(record.id)) continue;
      const last = lastAsked.get(record.id) ?? Math.max(Date.parse(record.createdAt), startedAt);
      if (at - last > staleMs) {
        resolve(record, "The session stopped asking");
        settled++;
      }
    }
    store.pruneBefore(new Date(at - KEPT_DAYS * 24 * 60 * 60 * 1000).toISOString());
    return settled;
  }

  return {
    open,
    waitForAnswer,
    withdraw,
    observe,
    answer,
    get: (id) => {
      const record = store.get(id);
      return record ? toPrompt(record) : undefined;
    },
    listPending: () => store.listPending().map(toPrompt),
    sweep,
  };
}

// The one service of the running server, for the code that can't be handed it.
let instance: SessionPromptService | undefined;

export function setSessionPromptService(service: SessionPromptService | undefined): void {
  instance = service;
}

/** Undefined until the server set it up, as in most tests. */
export function getSessionPromptService(): SessionPromptService | undefined {
  return instance;
}
