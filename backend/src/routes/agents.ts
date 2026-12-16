/**
 * Agents route for the Adjutant API.
 *
 * Endpoints:
 * - GET /api/agents - Get all agents as CrewMember list
 * - GET /api/agents/:agentId/persona-prompt - The persona prompt of an agent's callsign
 *
 * Agents are no longer started from here: the user starts Claude sessions in the Claude app.
 */

import { Router } from "express";
import { getFleetRoster } from "../services/agent-roster.js";
import { getPersonaService } from "../services/persona-service.js";
import { generatePersonaPrompt } from "../services/prompt-generator.js";
import { success, internalError, notFound } from "../utils/responses.js";

export const agentsRouter = Router();

/**
 * GET /api/agents
 * Returns all agents as a CrewMember list for the crew stats dashboard.
 */
agentsRouter.get("/", async (_req, res) => {
  // adj-xugvt: serve the MERGED fleet roster, not the tmux-derived listing.
  //
  // This route used to pass `getAgents()` straight through — tmux + bridge
  // sessions only — while MCP `list_agents` served that same list UNIONED with
  // the live MCP connection map. So an agent connected over MCP with no local
  // session (a worktree agent, or the Grok-hosted "Adjudicator" on 2026-09-02)
  // was present in one listing and absent from the other, and a coordinator
  // reading the wrong one concluded a live agent did not exist. Both surfaces
  // now read `getFleetRoster()`, and each entry carries `transport`/`injectable`
  // so the identity-vs-injectable-session distinction is data, not a property of
  // which endpoint you happened to call.
  try {
    return res.json(success(await getFleetRoster()));
  } catch (error) {
    const message = error instanceof Error && error.message.length > 0 ? error.message : "Failed to get agents list";
    return res.status(500).json(internalError(message));
  }
});

/**
 * GET /api/agents/:agentId/persona-prompt
 *
 * Returns the rendered persona prompt for the agent's linked persona, resolved by
 * callsign — the seam the persona-inject SessionStart hook curls to re-inject persona
 * context after compaction (adj-j0jpz), and the probe `adjutant doctor` uses to verify a
 * project is persona-wired. Keyed on the agent callsign (ADJUTANT_AGENT_ID), which is
 * always set in a spawned session — no dependency on ADJUTANT_PERSONA_ID propagating.
 *
 * 200 { prompt, personaId, personaName } — agent has a linked persona.
 * 404 — no persona linked to this callsign (a legitimate "generic agent" state; the hook
 *       stays silent on 404 and only warns LOUD on a 5xx/unreachable while a persona is
 *       expected, so a real regression is never swallowed).
 */
agentsRouter.get("/:agentId/persona-prompt", (req, res) => {
  const personaService = getPersonaService();
  if (!personaService) {
    return res.status(500).json(internalError("Persona service unavailable"));
  }
  const persona = personaService.getPersonaByCallsign(req.params.agentId);
  if (!persona) {
    return res.status(404).json(notFound("Persona for agent", req.params.agentId));
  }
  try {
    const prompt = generatePersonaPrompt(persona);
    return res.json(success({ prompt, personaId: persona.id, personaName: persona.name }));
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to generate persona prompt";
    return res.status(500).json(internalError(message));
  }
});
