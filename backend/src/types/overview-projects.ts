/**
 * Types + Zod schemas for the Mission Control portfolio rollup endpoint
 * (`GET /api/overview/projects`).
 *
 * One call returns, per project, the work in flight and how far along it is, what is
 * still queued, the agents on it, and a status beacon — plus portfolio totals — so
 * the iOS Mission Control map renders from a single request.
 *
 * Each schema is the single source of truth for both runtime validation (the route
 * validates the composed payload before enveloping) and the compile-time type.
 *
 * @module types/overview-projects
 */
import { z } from "zod";

// ============================================================================
// Agent marker
// ============================================================================

/**
 * A single agent on a project, drawn as a marker on the stream.
 * `status` is the raw `CrewMemberStatus` string (e.g. `working`, `idle`).
 */
export const AgentMarkerSchema = z.object({
  id: z.string(),
  status: z.string(),
});
export type AgentMarker = z.infer<typeof AgentMarkerSchema>;

// ============================================================================
// Active task — one node on a project's stream
// ============================================================================

/** A task node is `blocked` when an agent working on it is blocked or stuck. */
export const ActiveTaskStatusSchema = z.enum(["on_track", "blocked"]);
export type ActiveTaskStatus = z.infer<typeof ActiveTaskStatusSchema>;

/**
 * One top-level task that is in progress. The map draws each as a node branching off
 * the project's stream, with a completion ring, its agents, and a "heat" level.
 */
export const ActiveTaskRollupSchema = z.object({
  /** Task id, e.g. `T-42`. */
  id: z.string(),
  title: z.string(),
  /** 0–100: subtasks done. 0 for a task with no subtasks, until it is finished. */
  completionPercent: z.number(),
  subtasksDone: z.number(),
  subtasksTotal: z.number(),
  /** Agents assigned to the task or to one of its open subtasks. */
  agents: z.array(AgentMarkerSchema),
  /**
   * Agentic intensity in [0,1): engaged agents, work in progress, and how often they
   * have been reporting progress. Never reaches 1, so "busier = hotter" always has
   * room to grow. 0 when idle.
   */
  activityLevel: z.number(),
  status: ActiveTaskStatusSchema,
});
export type ActiveTaskRollup = z.infer<typeof ActiveTaskRollupSchema>;

// ============================================================================
// Per-project stream
// ============================================================================

/**
 * Project status beacon (green/amber/red): `blocked` if any of its agents is blocked
 * or stuck; else `needs_input` if an agent question is waiting on the operator; else
 * `on_track`.
 */
export const ProjectRollupStatusSchema = z.enum(["on_track", "needs_input", "blocked"]);
export type ProjectRollupStatus = z.infer<typeof ProjectRollupStatusSchema>;

/** One project's stream on the Mission Control map. */
export const ProjectStreamRollupSchema = z.object({
  projectId: z.string(),
  name: z.string(),
  /** 0–100 across everything in progress, weighted by subtasks. 0 when nothing is. */
  completionPercent: z.number(),
  /** Open work not started yet. A task with open subtasks counts as those subtasks. */
  tasksTodo: z.number(),
  /** Open work under way, counted the same way. */
  tasksInProgress: z.number(),
  agents: z.array(AgentMarkerSchema),
  /** Every agent on the project, whatever its status. */
  agentCount: z.number(),
  status: ProjectRollupStatusSchema,
  /** Top-level tasks in progress, furthest along first. */
  activeTasks: z.array(ActiveTaskRollupSchema),
  /** Same scale as {@link ActiveTaskRollupSchema.activityLevel}, for the whole project. */
  activityLevel: z.number(),
});
export type ProjectStreamRollup = z.infer<typeof ProjectStreamRollupSchema>;

// ============================================================================
// Portfolio totals
// ============================================================================

/** Portfolio-wide aggregates rendered in the map header. */
export const PortfolioTotalsSchema = z.object({
  projects: z.number(),
  /** Agents across all projects that are not offline. */
  agentsActive: z.number(),
  tasksTodo: z.number(),
  tasksInProgress: z.number(),
  /** Number of projects whose status is `blocked`. */
  blocked: z.number(),
  /** Number of projects whose status is `needs_input`. */
  needsInput: z.number(),
  /** Mean completion of the projects with work in progress; 0 when there are none. */
  completionPercent: z.number(),
});
export type PortfolioTotals = z.infer<typeof PortfolioTotalsSchema>;

// ============================================================================
// Endpoint response + query
// ============================================================================

/** The `data` payload of `GET /api/overview/projects`. */
export const OverviewProjectsResponseSchema = z.object({
  projects: z.array(ProjectStreamRollupSchema),
  totals: PortfolioTotalsSchema,
});
export type OverviewProjectsResponse = z.infer<typeof OverviewProjectsResponseSchema>;

/**
 * Query params for `GET /api/overview/projects`.
 *
 * `projectIds` is an optional comma-separated allow-list (`?projectIds=a,b,c`).
 * Parsing is default-safe: an absent, empty, or whitespace-only value yields
 * `undefined` (roll up everything), and unknown ids are ignored downstream.
 */
export const OverviewProjectsQuerySchema = z.object({
  projectIds: z
    .string()
    .optional()
    .transform((raw) => {
      if (!raw) return undefined;
      const ids = raw
        .split(",")
        .map((s) => s.trim())
        .filter((s) => s.length > 0);
      return ids.length > 0 ? ids : undefined;
    }),
});
export type OverviewProjectsQuery = z.infer<typeof OverviewProjectsQuerySchema>;
