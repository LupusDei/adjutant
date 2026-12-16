import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockListProjects, mockGetProject } = vi.hoisted(() => ({
  mockListProjects: vi.fn(),
  mockGetProject: vi.fn(),
}));

vi.mock("../../src/services/projects-service.js", () => ({
  listProjects: mockListProjects,
  getProject: mockGetProject,
}));

vi.mock("../../src/utils/index.js", () => ({ logWarn: vi.fn() }));

import { identifySession } from "../../src/services/mcp-identity.js";

const project = (id: string, path: string, name = path.split("/").pop()) => ({ id, name, path });

const IN_BLOOMFOLIO = { "x-project-root": "/code/bloomfolio" };

beforeEach(() => {
  const projects = [project("p-bloom", "/code/bloomfolio"), project("p-after", "/code/bloomfolio-after")];
  mockListProjects.mockReturnValue({ success: true, data: projects });
  mockGetProject.mockImplementation((id: string) => {
    const data = projects.find((p) => p.id === id);
    return data ? { success: true, data } : { success: false };
  });
});

describe("identifySession name", () => {
  it("should use the name a session brings along", () => {
    expect(identifySession({}, { "x-agent-id": "raynor" })).toMatchObject({ agentId: "raynor", anonymous: false });
    expect(identifySession({ agentId: "nova" }, { "x-agent-id": "raynor" })).toMatchObject({
      agentId: "nova",
      anonymous: false,
    });
  });

  // `.mcp.json` sends "unknown" for every session that nobody named.
  it.each([undefined, "", "unknown", "${ADJUTANT_AGENT_ID:-unknown}"])(
    "should name a session after its project when its own name is %j",
    (name) => {
      const session = identifySession({}, { ...IN_BLOOMFOLIO, "x-agent-id": name });

      expect(session.agentId).toMatch(/^bloomfolio-[0-9a-f]{4}$/);
      expect(session.anonymous).toBe(true);
    },
  );

  it("should keep the name of a desktop session when it connects again", () => {
    const connect = (id: string) => identifySession({}, { ...IN_BLOOMFOLIO, "x-claude-session": id }).agentId;

    expect(connect("local_1")).toBe(connect("local_1"));
    expect(connect("local_1")).not.toBe(connect("local_2"));
  });

  it("should keep the name of any other session when the server restarts", () => {
    const connect = (mcpSessionId?: string) => identifySession({}, IN_BLOOMFOLIO, mcpSessionId);
    const first = connect();

    expect(connect(first.sessionId)).toEqual(first);
    expect(connect().agentId).not.toBe(first.agentId);
  });

  it("should fall back to the folder when Adjutant doesn't know the project", () => {
    expect(identifySession({}, { "x-project-root": "/tmp/My Notes" }).agentId).toMatch(/^my-notes-[0-9a-f]{4}$/);
    expect(identifySession({}, {}).agentId).toMatch(/^session-[0-9a-f]{4}$/);
  });
});

describe("identifySession attended", () => {
  it("should expect nobody at a session that Adjutant started", () => {
    expect(identifySession({}, { "x-agent-id": "raynor", "x-claude-session": "" }).attended).toBe(false);
  });

  it("should expect the user at a session they opened, even if it has a name", () => {
    expect(identifySession({}, {}).attended).toBe(true);
    expect(identifySession({}, { "x-agent-id": "treasurer", "x-claude-session": "local_1" }).attended).toBe(true);
  });
});

describe("identifySession project", () => {
  const projectIn = (folder: string) => identifySession({}, { "x-project-root": folder }).projectContext?.projectId;

  it("should find the project from its folder, or any folder inside it", () => {
    expect(projectIn("/code/bloomfolio")).toBe("p-bloom");
    expect(projectIn("/code/bloomfolio/worktrees/checkout/web")).toBe("p-bloom");
  });

  it("should not mistake a project for one whose name starts the same", () => {
    expect(projectIn("/code/bloomfolio-after/web")).toBe("p-after");
    expect(projectIn("/code/bloomfolio-before")).toBeUndefined();
  });

  it("should pick the innermost project when one contains the other", () => {
    mockListProjects.mockReturnValue({ success: true, data: [project("all", "/code"), project("one", "/code/one")] });

    expect(projectIn("/code/one/src")).toBe("one");
    expect(projectIn("/code/two")).toBe("all");
  });

  it("should use the project id when one is given", () => {
    expect(identifySession({ projectId: "p-after" }, IN_BLOOMFOLIO).projectContext?.projectId).toBe("p-after");
    expect(identifySession({}, { ...IN_BLOOMFOLIO, "x-project-id": "p-after" }).projectContext).toEqual({
      projectId: "p-after",
      projectName: "bloomfolio-after",
      projectPath: "/code/bloomfolio-after",
    });
    expect(identifySession({ projectId: "gone" }, IN_BLOOMFOLIO).projectContext).toBeUndefined();
  });

  // Regression: such sessions used to land in the project the server itself runs in, so
  // whatever they filed ended up in the wrong list.
  it.each([{}, { "x-project-root": "" }, { "x-project-root": "${PWD}" }, { "x-project-root": "/somewhere/else" }])(
    "should leave the project open when the session doesn't tell: %j",
    (headers) => {
      mockListProjects.mockReturnValue({ success: true, data: [project("server", process.cwd())] });

      expect(identifySession({}, headers).projectContext).toBeUndefined();
    },
  );

  it("should leave the project open when the projects can't be read", () => {
    mockListProjects.mockReturnValue({ success: false });

    expect(projectIn("/code/bloomfolio")).toBeUndefined();
  });
});
