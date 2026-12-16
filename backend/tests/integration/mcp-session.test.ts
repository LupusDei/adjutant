/**
 * What a session experiences when it connects: a real MCP client talks to the real route over
 * HTTP. Only the projects are made up, and the one tool just tells who the server thinks it is.
 */

import type { Server } from "node:http";
import type { AddressInfo } from "node:net";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { ListRootsRequestSchema, type TextContent } from "@modelcontextprotocol/sdk/types.js";
import express from "express";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const { PROJECTS } = vi.hoisted(() => ({
  PROJECTS: [{ id: "p-notes", name: "Field Notes", path: "/code/Field Notes" }],
}));
vi.mock("../../src/services/projects-service.js", () => ({
  listProjects: () => ({ success: true, data: PROJECTS }),
  getProject: (id: string) => ({ success: true, data: PROJECTS.find((project) => project.id === id) }),
}));

import { mcpRouter } from "../../src/routes/mcp.js";
import {
  getAgentBySession,
  getConnectedAgents,
  getProjectContextBySession,
  resetMcpServer,
  setToolRegistrar,
} from "../../src/services/mcp-server.js";

let http: Server;
const clients: Client[] = [];

function startServer(): void {
  resetMcpServer();
  setToolRegistrar((server) => {
    server.tool("whoami", "Tell who is calling", {}, (_args, { sessionId = "" }) => {
      const who = { name: getAgentBySession(sessionId), project: getProjectContextBySession(sessionId)?.projectId };
      return { content: [{ type: "text", text: JSON.stringify(who) }] };
    });
  });
}

/** Connect the way Claude Code does. With a `folder`, the client can be asked where it runs. */
async function connect(headers: Record<string, string>, folder?: string): Promise<Client> {
  const client = new Client({ name: "test", version: "1.0.0" }, { capabilities: folder ? { roots: {} } : {} });
  if (folder) {
    client.setRequestHandler(ListRootsRequestSchema, () => ({ roots: [{ uri: folder }] }));
  }
  const { port } = http.address() as AddressInfo;
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), { requestInit: { headers } }),
  );
  clients.push(client);
  return client;
}

async function whoami(client: Client): Promise<{ name?: string; project?: string }> {
  const { content } = await client.callTool({ name: "whoami", arguments: {} });
  return JSON.parse((content as TextContent[])[0]?.text ?? "{}") as { name?: string; project?: string };
}

beforeAll(async () => {
  startServer();
  const app = express().use(express.json()).use("/mcp", mcpRouter);
  await new Promise<void>((listening) => {
    http = app.listen(0, "127.0.0.1", () => {
      listening();
    });
  });
});

afterEach(async () => {
  await Promise.all(clients.splice(0).map((client) => client.close()));
});

afterAll(() => {
  http.closeAllConnections();
  http.close();
});

describe("connecting to Adjutant over MCP", () => {
  it("should tell an agent who it is and that the user isn't at its terminal", async () => {
    const client = await connect({ "X-Agent-Id": "raynor", "X-Project-Root": "/code/Field Notes/worktrees/raynor" });

    expect(client.getInstructions()).toContain("You are raynor.");
    expect(await whoami(client)).toEqual({ name: "raynor", project: "p-notes" });
  });

  it("should give a session of the user a name they can recognize", async () => {
    const headers = { "X-Agent-Id": "unknown", "X-Project-Root": "/code/Field Notes", "X-Claude-Session": "local_1" };
    const client = await connect(headers);

    const { name, project } = await whoami(client);
    expect(name).toMatch(/^field-notes-[0-9a-f]{4}$/);
    expect(project).toBe("p-notes");
    expect(client.getInstructions()).toContain(`\`${name}\``);
    expect(await whoami(await connect(headers))).toEqual({ name, project });
  });

  // This is what a `.mcp.json` from an older version sends.
  it("should ask the client for its folder when the headers don't tell the project", async () => {
    const client = await connect({ "X-Agent-Id": "unknown", "X-Project-Root": "" }, "file:///code/Field%20Notes/web");

    await vi.waitFor(async () => {
      expect((await whoami(client)).project).toBe("p-notes");
    });
  });

  it("should leave the project open when the client can't tell either", async () => {
    const elsewhere = await connect({}, "file:///somewhere/else");
    const silent = await connect({});

    expect(await whoami(elsewhere)).toEqual({ name: expect.stringMatching(/^session-/) });
    expect(await whoami(silent)).toEqual({ name: expect.stringMatching(/^session-/) });
  });

  it("should keep sessions apart, and forget one when it ends", async () => {
    const raynor = await connect({ "X-Agent-Id": "raynor" });
    const nova = await connect({ "X-Agent-Id": "nova" });
    expect((await whoami(raynor)).name).toBe("raynor");
    expect((await whoami(nova)).name).toBe("nova");

    await (raynor.transport as StreamableHTTPClientTransport).terminateSession();

    const names = getConnectedAgents().map((session) => session.agentId);
    expect(names).toContain("nova");
    expect(names).not.toContain("raynor");
  });

  it("should recognize a session that returns after the server restarted", async () => {
    const client = await connect({ "X-Project-Root": "/code/Field Notes" });
    const before = await whoami(client);

    startServer();

    expect(getConnectedAgents()).toEqual([]);
    expect(await whoami(client)).toEqual(before);
  });
});
