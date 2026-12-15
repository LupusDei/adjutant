/**
 * Tests for `GET /api/overview` — the landing screen's data: projects, agents and
 * unread messages across the whole fleet.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import express from "express";
import request from "supertest";

vi.mock("../../src/services/projects-service.js", () => ({
  listProjects: vi.fn(),
}));

vi.mock("../../src/services/agents-service.js", () => ({
  getAgents: vi.fn(),
}));

import { createOverviewRouter } from "../../src/routes/overview.js";
import { getAgents } from "../../src/services/agents-service.js";
import type { MessageStore } from "../../src/services/message-store.js";
import { listProjects, type Project } from "../../src/services/projects-service.js";
import type { CrewMember } from "../../src/types/index.js";
import { fail, ok } from "../../src/types/service-result.js";

const store = {
  getUnreadCounts: vi.fn<MessageStore["getUnreadCounts"]>(),
  getUnreadSummaries: vi.fn<MessageStore["getUnreadSummaries"]>(),
};

const app = express();
// Safe: the route only reads the two unread accessors.
app.use("/api/overview", createOverviewRouter(store as unknown as MessageStore));

const PROJECT: Project = {
  id: "a1b2c3d4-0000-4000-8000-000000000001",
  name: "alpha",
  path: "/code/alpha",
  mode: "swarm",
  sessions: ["sess-1"],
  createdAt: "2026-01-01T00:00:00.000Z",
  autoDevelop: false,
};

const AGENT: CrewMember = {
  id: "raynor",
  name: "raynor",
  type: "agent",
  project: "alpha",
  status: "working",
  currentTask: "Fixing the login form",
  sessionId: "sess-1",
  cost: 1.25,
  contextPercent: 45,
};

beforeEach(() => {
  vi.mocked(listProjects).mockReturnValue(ok([PROJECT]));
  vi.mocked(getAgents).mockResolvedValue(ok([AGENT]));
  store.getUnreadCounts.mockReturnValue([]);
  store.getUnreadSummaries.mockReturnValue([]);
});

describe("GET /api/overview", () => {
  it("should return projects, agents and unread messages, and nothing else", async () => {
    const summary = {
      agentId: "raynor",
      unreadCount: 2,
      latestBody: "Done.",
      latestCreatedAt: "2026-12-15 10:00:00",
    };
    store.getUnreadCounts.mockReturnValue([{ agentId: "raynor", count: 2 }]);
    store.getUnreadSummaries.mockReturnValue([summary]);

    const res = await request(app).get("/api/overview");

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toEqual({
      projects: [{ id: PROJECT.id, name: "alpha", path: "/code/alpha" }],
      agents: [
        {
          id: "raynor",
          name: "raynor",
          status: "working",
          project: "alpha",
          currentTask: "Fixing the login form",
          unreadCount: 2,
          sessionId: "sess-1",
          cost: 1.25,
          contextPercent: 45,
        },
      ],
      unreadMessages: [summary],
    });
  });

  it("should send explicit nulls for what an agent has not reported", async () => {
    vi.mocked(getAgents).mockResolvedValue(
      ok([{ id: "kerrigan", name: "kerrigan", type: "agent", project: null, status: "idle" }]),
    );

    const res = await request(app).get("/api/overview");

    expect(res.body.data.agents[0]).toEqual({
      id: "kerrigan",
      name: "kerrigan",
      status: "idle",
      project: null,
      currentTask: null,
      unreadCount: 0,
      sessionId: null,
      cost: null,
      contextPercent: null,
    });
  });

  it("should include the persona when the agent has one", async () => {
    vi.mocked(getAgents).mockResolvedValue(
      ok([{ ...AGENT, personaId: "persona-1", personaSource: "hand-crafted" }]),
    );

    const res = await request(app).get("/api/overview");

    expect(res.body.data.agents[0]).toMatchObject({ personaId: "persona-1", personaSource: "hand-crafted" });
  });

  it("should return empty lists when there is nothing to show", async () => {
    vi.mocked(listProjects).mockReturnValue(ok([]));
    vi.mocked(getAgents).mockResolvedValue(ok([]));

    const res = await request(app).get("/api/overview");

    expect(res.body.data).toEqual({ projects: [], agents: [], unreadMessages: [] });
  });

  it("should still return projects and messages when the agents cannot be read", async () => {
    vi.mocked(getAgents).mockResolvedValue(fail("INTERNAL_ERROR", "tmux is not running"));

    const res = await request(app).get("/api/overview");

    expect(res.status).toBe(200);
    expect(res.body.data.agents).toEqual([]);
    expect(res.body.data.projects).toHaveLength(1);
  });

  it("should return 500 when the projects cannot be listed", async () => {
    vi.mocked(listProjects).mockReturnValue(fail("INTERNAL_ERROR", "disk read failed"));

    const res = await request(app).get("/api/overview");

    expect(res.status).toBe(500);
    expect(res.body).toMatchObject({ success: false, error: { message: "disk read failed" } });
  });

  it("should return 500 when something unexpected throws", async () => {
    vi.mocked(listProjects).mockImplementation(() => {
      throw new Error("unexpected crash");
    });

    const res = await request(app).get("/api/overview");

    expect(res.status).toBe(500);
    expect(res.body.success).toBe(false);
  });
});
