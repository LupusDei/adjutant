/**
 * Permission prompts and questions of Claude Code sessions (services/session-prompt-service.ts).
 *
 * For the plugin's PermissionRequest hook (`hooks/ask.sh`), on this computer only, like the other
 * hooks:
 *
 *   POST /hooks/claude/prompt               — the hook input as it is, with the same query
 *                                             parameters as /hooks/claude. Answers {"id"} when
 *                                             Adjutant takes the prompt, 204 when it leaves it
 *                                             to Claude Code.
 *   POST /hooks/claude/prompt/:id/wait      — waits for the answer. 200 with the JSON for the hook
 *                                             to print, 204 when nothing came yet (ask again),
 *                                             410 when it was settled elsewhere (print nothing).
 *   POST /hooks/claude/prompt/:id/withdraw  — the hook was stopped before an answer came.
 *
 * For the apps:
 *
 *   GET  /api/prompts             — prompts that wait for an answer, oldest first
 *   GET  /api/prompts/:id         — one prompt, also once it was settled
 *   POST /api/prompts/:id/answer  — {choice: "allow"} | {choice: "deny", message?}
 *                                   | {choice: "always", index} | {choice: "answer", answers}
 */

import { Router } from "express";
import { z } from "zod";

import { getSessionPromptService, PromptAnswerError } from "../services/session-prompt-service.js";
import { logWarn } from "../utils/index.js";
import { badRequest, conflict, notFound, serviceUnavailable, success, validationError } from "../utils/responses.js";
import { contextOf, HookInputSchema } from "./claude-hooks.js";

const PermissionRequestSchema = HookInputSchema.extend({
  tool_name: z.string().min(1),
  tool_input: z.record(z.string(), z.unknown()).optional(),
  permission_suggestions: z.array(z.unknown()).optional(),
  permission_mode: z.string().optional(),
});

export const promptHooksRouter = Router();

promptHooksRouter.post("/", (req, res) => {
  const input = PermissionRequestSchema.safeParse(req.body);
  const service = getSessionPromptService();
  if (!input.success || !service) {
    if (!input.success) logWarn("permission request not understood", { error: input.error.message });
    res.status(204).end();
    return;
  }
  const prompt = service.open(input.data, contextOf(req));
  if (!prompt) {
    res.status(204).end();
    return;
  }
  res.json({ id: prompt.id });
});

promptHooksRouter.post("/:id/wait", async (req, res) => {
  const service = getSessionPromptService();
  if (!service) {
    res.status(410).end();
    return;
  }
  const hangUp = new AbortController();
  res.on("close", () => {
    hangUp.abort();
  });
  const outcome = await service.waitForAnswer(req.params.id, hangUp.signal);
  if (res.writableEnded || hangUp.signal.aborted) return;
  if (outcome.kind === "answer") res.json(outcome.output);
  else if (outcome.kind === "none") res.status(204).end();
  else res.status(410).end();
});

promptHooksRouter.post("/:id/withdraw", (req, res) => {
  getSessionPromptService()?.withdraw(req.params.id);
  res.status(204).end();
});

const AnswerSchema = z.discriminatedUnion("choice", [
  z.object({ choice: z.literal("allow") }),
  z.object({ choice: z.literal("deny"), message: z.string().max(2000).optional() }),
  z.object({ choice: z.literal("always"), index: z.number().int().min(0) }),
  z.object({
    choice: z.literal("answer"),
    answers: z.record(z.string(), z.union([z.string().max(2000), z.array(z.string().max(2000))])),
  }),
]);

export const promptsRouter = Router();

promptsRouter.get("/", (_req, res) => {
  const service = getSessionPromptService();
  if (service) service.sweep();
  res.json(success(service?.listPending() ?? []));
});

promptsRouter.get("/:id", (req, res) => {
  const prompt = getSessionPromptService()?.get(req.params.id);
  if (!prompt) {
    res.status(404).json(notFound("Prompt", req.params.id));
    return;
  }
  res.json(success(prompt));
});

promptsRouter.post("/:id/answer", (req, res) => {
  const service = getSessionPromptService();
  if (!service) {
    res.status(503).json(serviceUnavailable("Prompts are not available"));
    return;
  }
  const answer = AnswerSchema.safeParse(req.body);
  if (!answer.success) {
    res.status(400).json(validationError(answer.error.message));
    return;
  }
  try {
    res.json(success(service.answer(req.params.id, answer.data)));
  } catch (err) {
    if (!(err instanceof PromptAnswerError)) throw err;
    if (err.code === "not_found") res.status(404).json(notFound("Prompt", req.params.id));
    else if (err.code === "not_pending") res.status(409).json(conflict(err.message));
    else res.status(400).json(badRequest(err.message));
  }
});
