/**
 * Starting and stopping Claude sessions, and giving a session a persona.
 *
 *   GET  /api/sessions/start-options  — whether sessions can be started now, and the personas, with
 *                                       the session that has each and its last conversations
 *   POST /api/sessions/start          — { projectId, personaId?, permissionMode, resume? }; answers
 *                                       once the session reported, with the session, or with why
 *                                       it couldn't start
 *   POST /api/sessions/:id/stop       — end a session Adjutant started
 *   PUT  /api/sessions/:id/persona    — { personaId } gives a session a persona; null takes it away
 *
 * Starting runs a program on this computer. These routes are behind the same checks as the rest of
 * the API (own-pages.ts, api-key.ts): this computer, or another device with a valid access key.
 * The project's folder comes from the database, never from the request.
 */

import { Router } from "express";
import { z } from "zod";

import type { SessionLauncher } from "../services/session-launcher.js";
import type { SessionPersonas } from "../services/session-personas.js";
import { error, success, validationError } from "../utils/responses.js";

const StartSchema = z.object({
  projectId: z.string().min(1),
  personaId: z.string().min(1).nullable().default(null),
  permissionMode: z.enum(["ask", "auto", "bypass"]),
  resume: z.boolean().default(false),
});

const PersonaSchema = z.object({
  personaId: z.string().min(1).nullable(),
});

export function createSessionLaunchRouter(deps: { launcher: SessionLauncher; personas: SessionPersonas }): Router {
  const router = Router();

  router.get("/start-options", async (_req, res) => {
    res.json(success(await deps.launcher.options()));
  });

  router.post("/start", async (req, res) => {
    const parsed = StartSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json(validationError(parsed.error.issues.map((issue) => issue.message).join("; ")));
      return;
    }
    const result = await deps.launcher.start(parsed.data);
    if (!result.ok) {
      res.status(result.status).json(error(result.problem, result.message));
      return;
    }
    res.status(201).json(success({ session: result.session, resumed: result.resumed }));
  });

  router.post("/:id/stop", async (req, res) => {
    const result = await deps.launcher.stop(req.params.id);
    if (!result.ok) {
      res.status(result.status).json(error(result.problem, result.message));
      return;
    }
    res.json(success({ session: result.session ?? null }));
  });

  router.put("/:id/persona", (req, res) => {
    const parsed = PersonaSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json(validationError("personaId must be a persona's id, or null"));
      return;
    }
    const result = deps.personas.assign(req.params.id, parsed.data.personaId);
    if (!result.ok) {
      res.status(result.status).json(error(result.status === 404 ? "not_found" : "busy", result.message));
      return;
    }
    res.json(success({ session: result.session }));
  });

  return router;
}
