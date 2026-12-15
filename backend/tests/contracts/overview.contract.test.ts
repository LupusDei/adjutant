/**
 * Contract test: `GET /api/overview` matches the schema web and iOS are written against.
 */
import { describe, it, expect, vi } from "vitest";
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
import { listProjects } from "../../src/services/projects-service.js";
import { OverviewResponseSchema } from "../../src/types/api-contracts.js";
import { ok } from "../../src/types/service-result.js";

const store = {
  getUnreadCounts: () => [{ agentId: "raynor", count: 1 }],
  getUnreadSummaries: () => [
    { agentId: "raynor", unreadCount: 1, latestBody: "Done.", latestCreatedAt: "2026-12-15 10:00:00" },
  ],
} as unknown as MessageStore; // Safe: the route only reads these two accessors.

const app = express();
app.use("/api/overview", createOverviewRouter(store));

describe("Overview API contract", () => {
  it("should match OverviewResponseSchema for a busy agent and one that has reported nothing", async () => {
    vi.mocked(listProjects).mockReturnValue(
      ok([
        {
          id: "a1b2c3d4-0000-4000-8000-000000000001",
          name: "alpha",
          path: "/code/alpha",
          mode: "swarm",
          sessions: [],
          createdAt: "2026-01-01T00:00:00.000Z",
          autoDevelop: false,
        },
      ]),
    );
    vi.mocked(getAgents).mockResolvedValue(
      ok([
        {
          id: "raynor",
          name: "raynor",
          type: "agent",
          project: "alpha",
          status: "working",
          currentTask: "Fixing the login form",
          sessionId: "sess-1",
          cost: 1.25,
          contextPercent: 45,
          personaId: "persona-1",
          personaSource: "hand-crafted",
        },
        { id: "kerrigan", name: "kerrigan", type: "agent", project: null, status: "idle" },
      ]),
    );

    const res = await request(app).get("/api/overview");

    expect(res.status).toBe(200);
    expect(OverviewResponseSchema.safeParse(res.body).error?.issues).toBeUndefined();
  });
});
