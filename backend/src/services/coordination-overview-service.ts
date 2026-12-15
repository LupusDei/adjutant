/**
 * Mission Control rollup — the `GET /api/overview/projects` payload.
 *
 * For each project: the tasks under way and how far along they are, what is still
 * queued, the agents on it, a status beacon, and an "activity level" the map turns
 * into heat. Plus portfolio totals for the header.
 *
 * Everything comes from local reads — a couple of SQLite queries for the whole fleet
 * and one agent snapshot — so there is nothing here to cache or time out.
 *
 * Layer: service. The route validates + envelopes; this file owns all derivation.
 *
 * @module services/coordination-overview-service
 */
import type { Project } from "./projects-service.js";
import type { TaskStore } from "./task-store.js";
import type { AgentQuestion, CrewMember } from "../types/index.js";
import type {
  ActiveTaskRollup,
  AgentMarker,
  OverviewProjectsResponse,
  PortfolioTotals,
  ProjectStreamRollup,
} from "../types/overview-projects.js";
import type { ServiceResult } from "../types/service-result.js";
import { TASK_LIST_MAX_LIMIT, type OpenTaskCounts, type Task } from "../types/tasks.js";

// ============================================================================
// Interface
// ============================================================================

export interface CoordinationOverviewDeps {
  listProjects: () => ServiceResult<Project[]>;
  tasks: Pick<TaskStore, "listTasks" | "countOpenByProject">;
  /** All agents across the fleet (matched to projects by name). */
  getAgents: () => Promise<ServiceResult<CrewMember[]>>;
  /** Open agent questions for a project (drives `needs_input`). */
  listOpenQuestions: (projectId: string) => AgentQuestion[];
  /** How many progress reports each agent has filed recently, by agent id. */
  getRecentProgressCounts: () => Map<string, number>;
}

export interface GetOverviewProjectsOptions {
  /** Roll up only these project ids. Unknown ids are ignored; empty means all. */
  projectIds?: string[];
}

export interface CoordinationOverviewService {
  /** Build the portfolio rollup, optionally for a subset of projects. */
  getOverviewProjects: (options?: GetOverviewProjectsOptions) => Promise<OverviewProjectsResponse>;
}

// ============================================================================
// Activity level
// ============================================================================

/** The signals behind the activity level. All are counts. */
export interface ActivitySignals {
  /** Agents that are doing something — not idle, not offline. */
  engagedAgents: number;
  tasksInProgress: number;
  recentProgressReports: number;
}

// A live agent is the strongest sign of work; a progress report is the lightest,
// because a single agent can file many.
const WEIGHT_AGENTS = 1;
const WEIGHT_TASKS = 0.6;
const WEIGHT_REPORTS = 0.35;

/**
 * How quickly the curve flattens. At 3, realistic loads (a handful of agents and
 * tasks) land between 0.2 and 0.85, where a difference is still visible.
 */
const SATURATION = 3;

/** Keeps the level below 1, so there is always room to look busier. */
const CEILING = 0.999;

/**
 * Agentic intensity in [0, 1), rising with every signal: a weighted sum squashed
 * through a saturating exponential, rounded to 3 decimals for stable JSON.
 */
export function computeActivityLevel(signals: ActivitySignals): number {
  const raw =
    WEIGHT_AGENTS * Math.max(0, signals.engagedAgents) +
    WEIGHT_TASKS * Math.max(0, signals.tasksInProgress) +
    WEIGHT_REPORTS * Math.max(0, signals.recentProgressReports);
  const level = 1 - Math.exp(-raw / SATURATION);
  return Math.min(CEILING, Math.round(level * 1000) / 1000);
}

// ============================================================================
// Helpers
// ============================================================================

const isOffline = (a: AgentMarker): boolean => a.status === "offline";
const isEngaged = (a: AgentMarker): boolean => !isOffline(a) && a.status !== "idle";
const isHeldUp = (a: AgentMarker): boolean => a.status === "blocked" || a.status === "stuck";

const NOTHING_OPEN: OpenTaskCounts = { todo: 0, inProgress: 0 };

function percent(done: number, total: number): number {
  return total === 0 ? 0 : Math.round((done / total) * 100);
}

/** Index a list by key, keeping list order within each key. Null keys are skipped. */
function groupBy<T>(items: T[], key: (item: T) => string | null): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const k = key(item);
    if (k === null) continue;
    const group = groups.get(k);
    if (group) group.push(item);
    else groups.set(k, [item]);
  }
  return groups;
}

// ============================================================================
// Factory
// ============================================================================

export function createCoordinationOverviewService(
  deps: CoordinationOverviewDeps,
): CoordinationOverviewService {
  /** Agents per project name. Empty when they can't be read: tasks still matter. */
  async function loadAgents(): Promise<Map<string, AgentMarker[]>> {
    const res = await deps.getAgents();
    const byName = groupBy(res.data ?? [], (a) => a.project || null);
    return new Map(
      [...byName].map(([name, agents]) => [name, agents.map(({ id, status }) => ({ id, status }))]),
    );
  }

  async function getOverviewProjects(
    options: GetOverviewProjectsOptions = {},
  ): Promise<OverviewProjectsResponse> {
    const listed = deps.listProjects();
    if (!listed.success || !listed.data) {
      throw new Error(listed.error?.message ?? "Failed to list projects for overview");
    }
    const wanted = options.projectIds?.length ? new Set(options.projectIds) : null;
    const projects = wanted ? listed.data.filter((p) => wanted.has(p.id)) : listed.data;

    const agentsByProject = await loadAgents();
    const progressCounts = deps.getRecentProgressCounts();
    const openCounts = deps.tasks.countOpenByProject();
    const openTasks = deps.tasks.listTasks({ status: "open", limit: TASK_LIST_MAX_LIMIT });
    const tasksByProject = groupBy(openTasks, (t) => (t.parentId === null ? t.projectId : null));
    const subtasksByParent = groupBy(openTasks, (t) => t.parentId);

    const activity = (agents: AgentMarker[], tasksInProgress: number): number =>
      computeActivityLevel({
        engagedAgents: agents.filter(isEngaged).length,
        tasksInProgress,
        recentProgressReports: agents.reduce((sum, a) => sum + (progressCounts.get(a.id) ?? 0), 0),
      });

    function rollupTask(task: Task, projectAgents: AgentMarker[]): ActiveTaskRollup {
      const openSubtasks = subtasksByParent.get(task.id) ?? [];
      const assignees = new Set([task, ...openSubtasks].map((t) => t.assignee));
      const agents = projectAgents.filter((a) => assignees.has(a.id));
      // Same rule as the counts: a task with open subtasks is represented by them.
      const inProgress =
        openSubtasks.length > 0 ? openSubtasks.filter((t) => t.status === "in_progress").length : 1;
      return {
        id: task.id,
        title: task.title,
        completionPercent: percent(task.subtaskDoneCount, task.subtaskCount),
        subtasksDone: task.subtaskDoneCount,
        subtasksTotal: task.subtaskCount,
        agents,
        activityLevel: activity(agents, inProgress),
        status: agents.some(isHeldUp) ? "blocked" : "on_track",
      };
    }

    function rollupProject(project: Project): ProjectStreamRollup {
      const agents = agentsByProject.get(project.name) ?? [];
      const counts = openCounts.get(project.id) ?? NOTHING_OPEN;
      const active = (tasksByProject.get(project.id) ?? []).filter((t) => t.status === "in_progress");
      const status = agents.some(isHeldUp)
        ? "blocked"
        : deps.listOpenQuestions(project.id).length > 0
          ? "needs_input"
          : "on_track";
      return {
        projectId: project.id,
        name: project.name,
        // A task with no subtasks counts as one unit, so it weighs in as unfinished.
        completionPercent: percent(
          active.reduce((sum, t) => sum + t.subtaskDoneCount, 0),
          active.reduce((sum, t) => sum + Math.max(1, t.subtaskCount), 0),
        ),
        tasksTodo: counts.todo,
        tasksInProgress: counts.inProgress,
        agents,
        agentCount: agents.length,
        status,
        activeTasks: active
          .map((t) => rollupTask(t, agents))
          .sort((a, b) => b.completionPercent - a.completionPercent),
        activityLevel: activity(agents, counts.inProgress),
      };
    }

    const rollups = projects.map(rollupProject);
    return { projects: rollups, totals: computeTotals(rollups) };
  }

  return { getOverviewProjects };
}

// ============================================================================
// Portfolio totals
// ============================================================================

/** Aggregate the per-project rollups into the map-header totals. */
export function computeTotals(rollups: ProjectStreamRollup[]): PortfolioTotals {
  const sum = (pick: (r: ProjectStreamRollup) => number): number =>
    rollups.reduce((total, r) => total + pick(r), 0);
  const underWay = rollups.filter((r) => r.activeTasks.length > 0);

  return {
    projects: rollups.length,
    agentsActive: sum((r) => r.agents.filter((a) => !isOffline(a)).length),
    tasksTodo: sum((r) => r.tasksTodo),
    tasksInProgress: sum((r) => r.tasksInProgress),
    blocked: rollups.filter((r) => r.status === "blocked").length,
    needsInput: rollups.filter((r) => r.status === "needs_input").length,
    completionPercent:
      underWay.length === 0
        ? 0
        : Math.round(underWay.reduce((total, r) => total + r.completionPercent, 0) / underWay.length),
  };
}
