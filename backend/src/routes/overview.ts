/**
 * Overview routes.
 *
 * - GET /api/overview          — projects, agents and unread messages for the landing screen
 * - GET /api/overview/projects — Mission Control: work, agents and status per project
 */

import { Router } from "express";

import { getAgents } from "../services/agents-service.js";
import type { CoordinationOverviewService } from "../services/coordination-overview-service.js";
import type { MessageStore } from "../services/message-store.js";
import { listProjects } from "../services/projects-service.js";
import {
  OverviewProjectsQuerySchema,
  OverviewProjectsResponseSchema,
} from "../types/overview-projects.js";
import { success, internalError, serviceUnavailable } from "../utils/responses.js";

/** How many agents' unread summaries the landing screen shows. */
const UNREAD_SUMMARY_LIMIT = 8;

/**
 * Creates the overview router.
 *
 * @param store - Message store for unread counts/summaries.
 * @param coordinationService - Backs `GET /api/overview/projects`. When omitted, that
 *   sub-route responds 503; the root overview route is unaffected.
 */
export function createOverviewRouter(
  store: MessageStore,
  coordinationService?: CoordinationOverviewService
): Router {
  const router = Router();

  /**
   * GET /api/overview/projects[?projectIds=a,b,c]
   * Thin adapter: delegate to the service, validate the payload, envelope it. A
   * malformed `projectIds` means "no filter", never a 400.
   */
  router.get("/projects", async (req, res) => {
    if (!coordinationService) {
      return res
        .status(503)
        .json(serviceUnavailable("Coordination overview is not available"));
    }
    try {
      const query = OverviewProjectsQuerySchema.safeParse(req.query);
      const projectIds = query.success ? query.data.projectIds : undefined;
      const rollup = await coordinationService.getOverviewProjects(
        projectIds ? { projectIds } : undefined
      );
      const parsed = OverviewProjectsResponseSchema.safeParse(rollup);
      if (!parsed.success) {
        return res
          .status(500)
          .json(internalError("Overview rollup failed validation", parsed.error.message));
      }
      return res.json(success(parsed.data));
    } catch (err) {
      return res
        .status(500)
        .json(internalError(err instanceof Error ? err.message : "Failed to build overview rollup"));
    }
  });

  /** GET /api/overview — everything the landing screen needs, across all projects. */
  router.get("/", async (_req, res) => {
    try {
      const projectsResult = listProjects();
      if (!projectsResult.success || !projectsResult.data) {
        return res
          .status(500)
          .json(internalError(projectsResult.error?.message ?? "Failed to list projects"));
      }

      const agentsResult = await getAgents();
      const unread = new Map(store.getUnreadCounts().map((c) => [c.agentId, c.count]));

      const agents = (agentsResult.data ?? []).map((a) => ({
        id: a.id,
        name: a.name,
        status: a.status,
        project: a.project ?? null,
        currentTask: a.currentTask ?? null,
        unreadCount: unread.get(a.id) ?? unread.get(a.name) ?? 0,
        sessionId: a.sessionId ?? null,
        cost: a.cost ?? null,
        contextPercent: a.contextPercent ?? null,
        ...(a.personaId ? { personaId: a.personaId, personaSource: a.personaSource } : {}),
      }));

      return res.json(
        success({
          projects: projectsResult.data.map(({ id, name, path }) => ({ id, name, path })),
          agents,
          unreadMessages: store.getUnreadSummaries(UNREAD_SUMMARY_LIMIT),
        })
      );
    } catch (err) {
      return res
        .status(500)
        .json(internalError(err instanceof Error ? err.message : "Failed to get overview"));
    }
  });

  return router;
}
