/**
 * Where the hooks of Claude Code sessions report (`hooks/hooks.json` in the plugin).
 *
 *   POST /hooks/claude       — a hook happened. Stop gets the messages waiting for the session.
 *   POST /hooks/claude/wait  — an idle session's waiter asks for messages. Answers
 *                              200 with the text to wake the session with,
 *                              204 when nothing came: ask again,
 *                              410 when it should stop waiting.
 *
 * The body is Claude Code's hook input as it is. The hook adds what only its environment knows
 * as query parameters: `pid` (the Claude Code process), `host` (the desktop app's conversation),
 * `remote` (the Remote Control session), `agent` (a name it was given) and, for the waiter,
 * `since` (when it started, in milliseconds).
 *
 * Like `/mcp`, this is for sessions on this computer, so it needs no API key.
 */

import { Router, type Request } from "express";
import { z } from "zod";

import { getClaudeSessionService, type HookContext } from "../services/claude-session-service.js";
import { getSessionPromptService } from "../services/session-prompt-service.js";
import { logWarn } from "../utils/index.js";

export const HookInputSchema = z.looseObject({
  session_id: z.string().min(1),
  hook_event_name: z.string().min(1),
  cwd: z.string().optional(),
  prompt: z.string().optional(),
  source: z.string().optional(),
  notification_type: z.string().optional(),
  stop_hook_active: z.boolean().optional(),
});

const ContextSchema = z.object({
  pid: z.coerce.number().int().positive().optional().catch(undefined),
  host: z.string().optional(),
  remote: z.string().optional(),
  agent: z.string().optional(),
  since: z.coerce.number().optional().catch(undefined),
});

/** An empty value, or one the shell didn't fill in, counts as missing. */
function filled(value: string | undefined): string | undefined {
  return value !== undefined && value !== "" && !value.includes("$") ? value : undefined;
}

export function contextOf(req: Request): HookContext & { since?: number | undefined } {
  const query = ContextSchema.parse(req.query);
  return {
    pid: query.pid,
    hostSessionId: filled(query.host),
    remoteSessionId: filled(query.remote),
    agentName: filled(query.agent),
    since: query.since,
  };
}

export const claudeHooksRouter = Router();

claudeHooksRouter.post("/", (req, res) => {
  const input = HookInputSchema.safeParse(req.body);
  const service = getClaudeSessionService();
  // Never make a hook fail: Claude would show the user an error for something they can't fix.
  if (!input.success || !service) {
    if (!input.success) logWarn("hook input not understood", { error: input.error.message });
    res.json({});
    return;
  }
  res.json(service.handleHook(input.data, contextOf(req)));
  // A prompt of the session that this report shows was answered elsewhere is settled.
  getSessionPromptService()?.observe(input.data);
});

claudeHooksRouter.post("/wait", async (req, res) => {
  const input = HookInputSchema.safeParse(req.body);
  const service = getClaudeSessionService();
  if (!input.success || !service) {
    res.status(410).end();
    return;
  }

  const { since, ...context } = contextOf(req);
  const hangUp = new AbortController();
  res.on("close", () => {
    hangUp.abort();
  });

  const outcome = await service.wait(input.data, context, since ?? Date.now(), hangUp.signal);
  if (res.writableEnded || hangUp.signal.aborted) return;
  if (outcome.kind === "message") res.type("text/plain").send(outcome.text);
  else if (outcome.kind === "none") res.status(204).end();
  else res.status(410).end();
});
