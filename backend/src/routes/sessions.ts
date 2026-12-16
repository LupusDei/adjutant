/**
 * The Claude Code sessions on this computer, as their hooks report them.
 *
 *   GET /api/sessions      — open sessions, and those that ended in the last day, newest first
 *   GET /api/sessions/:id  — one session
 *
 * Sessions are started and stopped in the Claude apps. To write to one, send a message to its
 * `agentId` (POST /api/messages): it gets it when it next stops, or is woken if it is idle.
 */

import { Router } from "express";

import { getClaudeSessionService } from "../services/claude-session-service.js";
import { notFound, success } from "../utils/responses.js";

/** How long an ended session stays in the list. */
const ENDED_WITHIN_MS = 24 * 60 * 60 * 1000;

export const sessionsRouter = Router();

sessionsRouter.get("/", (_req, res) => {
  const service = getClaudeSessionService();
  if (service) service.sweep();
  res.json(success(service?.list({ endedWithinMs: ENDED_WITHIN_MS }) ?? []));
});

sessionsRouter.get("/:id", (req, res) => {
  const session = getClaudeSessionService()?.get(req.params.id);
  if (!session) {
    res.status(404).json(notFound("Session", req.params.id));
    return;
  }
  res.json(success(session));
});
