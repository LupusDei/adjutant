/**
 * Unit tests for the Mission Control rollup.
 *
 * Tasks come from a real TaskStore on an in-memory database (real migrations, real
 * SQL), so the counts and progress asserted here are the ones production computes.
 * Agents, questions and progress cadence are injected.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import Database from "better-sqlite3";

import {
  createCoordinationOverviewService,
  computeActivityLevel,
  computeTotals,
  type CoordinationOverviewDeps,
} from "../../src/services/coordination-overview-service.js";
import { runMigrations } from "../../src/services/database.js";
import type { Project } from "../../src/services/projects-service.js";
import { createTaskStore, type CreateTaskParams, type TaskStore } from "../../src/services/task-store.js";
import type { AgentQuestion, CrewMember } from "../../src/types/index.js";
import { OverviewProjectsResponseSchema } from "../../src/types/overview-projects.js";
import { ok, fail } from "../../src/types/service-result.js";
import type { Task } from "../../src/types/tasks.js";

const ALPHA = "11111111-aaaa-4aaa-8aaa-111111111111";
const BETA = "22222222-bbbb-4bbb-8bbb-222222222222";

let db: Database.Database;
let store: TaskStore;

beforeEach(() => {
  db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  runMigrations(db);
  store = createTaskStore(db);
});

afterEach(() => {
  db.close();
});

// ---------------------------------------------------------------------------
// Factories
// ---------------------------------------------------------------------------

function create(input: CreateTaskParams): Task {
  return store.createTask(input).task;
}

function project(id: string, name: string): Project {
  return {
    id,
    name,
    path: `/code/${name}`,
    mode: "swarm",
    sessions: [],
    createdAt: "2026-07-01T00:00:00.000Z",
    autoDevelop: false,
  };
}

function agent(id: string, projectName: string, status: CrewMember["status"]): CrewMember {
  return { id, name: id, type: "agent", project: projectName, status };
}

function question(projectId: string): AgentQuestion {
  return {
    id: `q-${projectId}`,
    projectId,
    agentId: "raynor",
    body: "Which cache backend?",
    urgency: "high",
    status: "open",
    createdAt: "2026-07-22T10:00:00.000Z",
  };
}

interface Scenario {
  projects?: Project[];
  agents?: CrewMember[];
  questions?: AgentQuestion[];
  /** Recent `report_progress` count per agent id. */
  progress?: Record<string, number>;
}

function rollup(
  scenario: Scenario = {},
  overrides: Partial<CoordinationOverviewDeps> = {},
  options?: { projectIds?: string[] },
) {
  return createCoordinationOverviewService({
    listProjects: () => ok(scenario.projects ?? [project(ALPHA, "alpha"), project(BETA, "beta")]),
    tasks: store,
    getAgents: async () => ok(scenario.agents ?? []),
    listOpenQuestions: (id) => (scenario.questions ?? []).filter((q) => q.projectId === id),
    getRecentProgressCounts: () => new Map(Object.entries(scenario.progress ?? {})),
    ...overrides,
  }).getOverviewProjects(options);
}

// ---------------------------------------------------------------------------
// computeActivityLevel
// ---------------------------------------------------------------------------

describe("computeActivityLevel", () => {
  const level = (engagedAgents: number, tasksInProgress: number, recentProgressReports: number) =>
    computeActivityLevel({ engagedAgents, tasksInProgress, recentProgressReports });

  it("should be 0 when nothing is happening", () => {
    expect(level(0, 0, 0)).toBe(0);
  });

  it("should rise with each signal on its own", () => {
    expect(level(2, 0, 0)).toBeGreaterThan(level(1, 0, 0));
    expect(level(0, 4, 0)).toBeGreaterThan(level(0, 1, 0));
    expect(level(0, 0, 5)).toBeGreaterThan(level(0, 0, 1));
  });

  it("should add the signals up", () => {
    expect(level(1, 1, 1)).toBeGreaterThan(Math.max(level(1, 0, 0), level(0, 1, 0), level(0, 0, 1)));
  });

  it("should never reach 1, so a busier project can always look hotter", () => {
    expect(level(3, 4, 6)).toBeLessThan(0.97);
    expect(level(500, 500, 500)).toBeLessThan(1);
  });

  it("should treat negative inputs as 0", () => {
    expect(level(-5, -2, -1)).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Project rollup
// ---------------------------------------------------------------------------

describe("getOverviewProjects", () => {
  it("should roll up a project's active work, queue and agents", async () => {
    const login = create({ projectId: ALPHA, title: "Login", status: "in_progress" });
    create({ projectId: ALPHA, title: "form", parentId: login.id, status: "done" });
    create({ projectId: ALPHA, title: "api", parentId: login.id, status: "in_progress", assignee: "raynor" });
    create({ projectId: ALPHA, title: "tests", parentId: login.id });
    create({ projectId: ALPHA, title: "Docs" });

    const result = await rollup({ agents: [agent("raynor", "alpha", "working")] });

    expect(OverviewProjectsResponseSchema.safeParse(result).success).toBe(true);
    const alpha = result.projects[0];
    expect(alpha).toMatchObject({
      projectId: ALPHA,
      name: "alpha",
      completionPercent: 33,
      // "tests" and "Docs" are queued, "api" is under way. "Login" is the sum of its parts.
      tasksTodo: 2,
      tasksInProgress: 1,
      agents: [{ id: "raynor", status: "working" }],
      agentCount: 1,
      status: "on_track",
    });
    expect(alpha?.activeTasks).toHaveLength(1);
    expect(alpha?.activeTasks[0]).toMatchObject({
      id: login.id,
      title: "Login",
      completionPercent: 33,
      subtasksDone: 1,
      subtasksTotal: 3,
      agents: [{ id: "raynor", status: "working" }],
      status: "on_track",
    });
  });

  it("should report a project with no tasks and no agents as empty and on track", async () => {
    const result = await rollup({ projects: [project(ALPHA, "alpha")] });

    expect(result.projects).toEqual([
      {
        projectId: ALPHA,
        name: "alpha",
        completionPercent: 0,
        tasksTodo: 0,
        tasksInProgress: 0,
        agents: [],
        agentCount: 0,
        status: "on_track",
        activeTasks: [],
        activityLevel: 0,
      },
    ]);
  });

  it("should weight project completion by subtasks, counting a plain task as one", async () => {
    const big = create({ projectId: ALPHA, title: "big", status: "in_progress" });
    for (const title of ["a", "b", "c"]) {
      create({ projectId: ALPHA, title, parentId: big.id, status: "done" });
    }
    create({ projectId: ALPHA, title: "small", status: "in_progress" });

    const result = await rollup();

    // 3 of 3 subtasks, plus one unfinished plain task: 3 / 4.
    expect(result.projects[0]?.completionPercent).toBe(75);
  });

  it("should list active tasks furthest along first and leave out queued and finished ones", async () => {
    const early = create({ projectId: ALPHA, title: "early", status: "in_progress" });
    create({ projectId: ALPHA, title: "e1", parentId: early.id });
    const late = create({ projectId: ALPHA, title: "late", status: "in_progress" });
    create({ projectId: ALPHA, title: "l1", parentId: late.id, status: "done" });
    create({ projectId: ALPHA, title: "queued" });
    create({ projectId: ALPHA, title: "finished", status: "done" });

    const result = await rollup();

    expect(result.projects[0]?.activeTasks.map((t) => t.title)).toEqual(["late", "early"]);
  });

  it("should keep projects' tasks and agents apart", async () => {
    create({ projectId: ALPHA, title: "a", status: "in_progress" });
    create({ projectId: BETA, title: "b" });

    const result = await rollup({ agents: [agent("raynor", "alpha", "working")] });

    expect(result.projects.map((p) => [p.name, p.tasksTodo, p.tasksInProgress, p.agentCount])).toEqual([
      ["alpha", 0, 1, 1],
      ["beta", 1, 0, 0],
    ]);
  });

  it("should attribute agents to a task through the task itself or an open subtask, not a finished one", async () => {
    const task = create({ projectId: ALPHA, title: "t", status: "in_progress", assignee: "raynor" });
    create({ projectId: ALPHA, title: "open", parentId: task.id, assignee: "kerrigan" });
    create({ projectId: ALPHA, title: "finished", parentId: task.id, assignee: "zeratul", status: "done" });

    const result = await rollup({
      agents: ["raynor", "kerrigan", "zeratul", "artanis"].map((id) => agent(id, "alpha", "working")),
    });

    expect(result.projects[0]?.activeTasks[0]?.agents.map((a) => a.id)).toEqual(["raynor", "kerrigan"]);
    expect(result.projects[0]?.agentCount).toBe(4);
  });

  // -- status beacon ---------------------------------------------------------

  it("should be blocked when an agent is blocked or stuck, even with a question open", async () => {
    const result = await rollup({
      agents: [agent("raynor", "alpha", "blocked"), agent("kerrigan", "beta", "stuck")],
      questions: [question(ALPHA)],
    });

    expect(result.projects.map((p) => p.status)).toEqual(["blocked", "blocked"]);
  });

  it("should need input when a question is open and no one is blocked", async () => {
    const result = await rollup({ questions: [question(ALPHA)] });

    expect(result.projects.map((p) => p.status)).toEqual(["needs_input", "on_track"]);
  });

  it("should mark only the task whose agent is blocked", async () => {
    create({ projectId: ALPHA, title: "held up", status: "in_progress", assignee: "raynor" });
    create({ projectId: ALPHA, title: "moving", status: "in_progress", assignee: "kerrigan" });

    const result = await rollup({
      agents: [agent("raynor", "alpha", "blocked"), agent("kerrigan", "alpha", "working")],
    });

    expect(result.projects[0]?.activeTasks.map((t) => [t.title, t.status])).toEqual([
      ["held up", "blocked"],
      ["moving", "on_track"],
    ]);
  });

  // -- activity --------------------------------------------------------------

  it("should count engaged agents towards activity, but not idle or offline ones", async () => {
    const busy = await rollup({ agents: [agent("raynor", "alpha", "working")] });
    const quiet = await rollup({
      agents: [agent("raynor", "alpha", "idle"), agent("kerrigan", "alpha", "offline")],
    });

    expect(busy.projects[0]?.activityLevel).toBeGreaterThan(0);
    expect(quiet.projects[0]?.activityLevel).toBe(0);
  });

  it("should heat up with work in progress and with how often agents report", async () => {
    const raynor = [agent("raynor", "alpha", "working")];
    const baseline = await rollup({ agents: raynor });
    create({ projectId: ALPHA, title: "t", status: "in_progress", assignee: "raynor" });
    const working = await rollup({ agents: raynor });
    const reporting = await rollup({ agents: raynor, progress: { raynor: 4 } });

    const [idle, started, chatty] = [baseline, working, reporting].map((r) => r.projects[0]?.activityLevel ?? -1);
    expect(started).toBeGreaterThan(idle ?? 1);
    expect(chatty).toBeGreaterThan(started ?? 1);
    expect(reporting.projects[0]?.activeTasks[0]?.activityLevel).toBeGreaterThan(
      working.projects[0]?.activeTasks[0]?.activityLevel ?? 1,
    );
  });

  it("should give a busier task a higher level than a quieter one in the same project", async () => {
    const busy = create({ projectId: ALPHA, title: "busy", status: "in_progress" });
    create({ projectId: ALPHA, title: "b1", parentId: busy.id, status: "in_progress", assignee: "raynor" });
    create({ projectId: ALPHA, title: "b2", parentId: busy.id, status: "in_progress", assignee: "kerrigan" });
    create({ projectId: ALPHA, title: "quiet", status: "in_progress" });

    const result = await rollup({
      agents: [agent("raynor", "alpha", "working"), agent("kerrigan", "alpha", "working")],
    });

    const level = new Map(result.projects[0]?.activeTasks.map((t) => [t.title, t.activityLevel]));
    expect(level.get("busy")).toBeGreaterThan(level.get("quiet") ?? 1);
    expect(level.get("quiet")).toBeGreaterThan(0);
  });

  // -- projectIds filter -----------------------------------------------------

  it("should roll up only the requested projects, totals included", async () => {
    create({ projectId: ALPHA, title: "a" });
    create({ projectId: BETA, title: "b" });

    const result = await rollup({}, {}, { projectIds: [BETA, "unknown-id"] });

    expect(result.projects.map((p) => p.projectId)).toEqual([BETA]);
    expect(result.totals).toMatchObject({ projects: 1, tasksTodo: 1 });
  });

  it("should roll up every project when the filter is empty", async () => {
    const result = await rollup({}, {}, { projectIds: [] });

    expect(result.projects).toHaveLength(2);
  });

  // -- failures --------------------------------------------------------------

  it("should throw when the projects cannot be listed", async () => {
    await expect(
      rollup({}, { listProjects: () => fail("INTERNAL_ERROR", "disk read failed") }),
    ).rejects.toThrow("disk read failed");
  });

  it("should still return the tasks when the agents cannot be read", async () => {
    create({ projectId: ALPHA, title: "a", status: "in_progress" });

    const result = await rollup({}, { getAgents: async () => fail("INTERNAL_ERROR", "no agents") });

    expect(result.projects[0]).toMatchObject({ tasksInProgress: 1, agents: [], agentCount: 0 });
  });
});

// ---------------------------------------------------------------------------
// Totals
// ---------------------------------------------------------------------------

describe("computeTotals", () => {
  it("should sum work and beacons, and count agents that are not offline", async () => {
    create({ projectId: ALPHA, title: "a1", status: "in_progress" });
    create({ projectId: ALPHA, title: "a2" });
    create({ projectId: BETA, title: "b1" });

    const { totals } = await rollup({
      agents: [
        agent("raynor", "alpha", "blocked"),
        agent("kerrigan", "beta", "idle"),
        agent("zeratul", "beta", "offline"),
      ],
      questions: [question(BETA)],
    });

    expect(totals).toEqual({
      projects: 2,
      agentsActive: 2,
      tasksTodo: 2,
      tasksInProgress: 1,
      blocked: 1,
      needsInput: 1,
      completionPercent: 0,
    });
  });

  it("should average completion over the projects with work in progress only", async () => {
    const a = create({ projectId: ALPHA, title: "a", status: "in_progress" });
    create({ projectId: ALPHA, title: "a1", parentId: a.id, status: "done" });
    create({ projectId: ALPHA, title: "a2", parentId: a.id });
    create({ projectId: BETA, title: "queued only" });

    const { totals } = await rollup();

    expect(totals.completionPercent).toBe(50);
  });

  it("should be all zeros when there are no projects", () => {
    expect(computeTotals([])).toEqual({
      projects: 0,
      agentsActive: 0,
      tasksTodo: 0,
      tasksInProgress: 0,
      blocked: 0,
      needsInput: 0,
      completionPercent: 0,
    });
  });
});
