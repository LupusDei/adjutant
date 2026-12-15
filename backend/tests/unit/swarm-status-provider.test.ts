/** Tests for what GET /api/status reports about this deployment. */
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../../src/services/agent-roster.js", () => ({
  getFleetRoster: vi.fn(),
}));
vi.mock("../../src/services/workspace.js", () => ({
  resolveWorkspaceRoot: () => "/code/adjutant",
  loadWorkspaceConfig: vi.fn(),
}));

import { getFleetRoster, type RosterEntry } from "../../src/services/agent-roster.js";
import { SwarmStatusProvider } from "../../src/services/status/swarm-status-provider.js";
import { loadWorkspaceConfig } from "../../src/services/workspace.js";

const connected: RosterEntry = {
  id: "nova", name: "nova", type: "agent", project: "adjutant", status: "idle", transport: "mcp", injectable: false,
};

beforeEach(() => {
  vi.mocked(getFleetRoster).mockResolvedValue([connected]);
  vi.mocked(loadWorkspaceConfig).mockResolvedValue({});
});

describe("SwarmStatusProvider.getStatus", () => {
  it("should list every agent in the fleet, also those without a terminal here", async () => {
    const result = await new SwarmStatusProvider().getStatus();

    expect(result.data?.agents).toEqual([connected]);
  });

  it("should name the workspace after its folder when the config has no name", async () => {
    const result = await new SwarmStatusProvider().getStatus();

    expect(result.data?.workspace).toEqual({ name: "adjutant", root: "/code/adjutant" });
  });

  it("should say why when the workspace cannot be read", async () => {
    vi.mocked(loadWorkspaceConfig).mockRejectedValue(new Error("config is not valid JSON"));

    const result = await new SwarmStatusProvider().getStatus();

    expect(result).toEqual({ success: false, error: { code: "STATUS_ERROR", message: "config is not valid JSON" } });
  });
});
