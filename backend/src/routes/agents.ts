/**
 * Agents route for the Adjutant API.
 *
 * Endpoints:
 * - GET /api/agents - Get all agents as CrewMember list
 *
 * Agents are no longer started from here: the user starts Claude sessions in the Claude app.
 */

import { Router } from "express";
import { getFleetRoster } from "../services/agent-roster.js";
import { success, internalError } from "../utils/responses.js";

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
