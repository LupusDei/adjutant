import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { initMcpJson } from "../../../cli/commands/init.js";
import { removeOldProtocol, upgradeMcpJson } from "../../../cli/commands/upgrade.js";
import { MCP_SERVER_ENTRY } from "../../../cli/lib/mcp-config.js";

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "cli-upgrade-test-"));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("removeOldProtocol", () => {
  const protocol = () => join(dir, ".adjutant", "PRIME.md");

  function writeProtocol(content: string): void {
    mkdirSync(join(dir, ".adjutant"), { recursive: true });
    writeFileSync(protocol(), content);
  }

  it("should delete the copy that older versions wrote, and the folder with it", () => {
    writeProtocol("# Adjutant Agent Protocol\n\n> **Context Recovery**: …\n");

    const result = removeOldProtocol(join(dir, ".adjutant"), ".adjutant/PRIME.md");

    expect(result).toMatchObject({ name: ".adjutant/PRIME.md", status: "created" });
    expect(result?.message).toContain("removed");
    expect(existsSync(join(dir, ".adjutant"))).toBe(false);
  });

  it("should keep the folder when something else is in it", () => {
    writeProtocol("# Adjutant Agent Protocol\n");
    writeFileSync(join(dir, ".adjutant", "adjutant.db"), "");

    removeOldProtocol(join(dir, ".adjutant"), ".adjutant/PRIME.md");

    expect(existsSync(protocol())).toBe(false);
    expect(existsSync(join(dir, ".adjutant", "adjutant.db"))).toBe(true);
  });

  it("should leave the file alone when someone wrote it themselves", () => {
    writeProtocol("# Notes for this project\n");

    const result = removeOldProtocol(join(dir, ".adjutant"), ".adjutant/PRIME.md");

    expect(result).toMatchObject({ status: "skipped" });
    expect(readFileSync(protocol(), "utf-8")).toBe("# Notes for this project\n");
  });

  it("should have nothing to report when there is no copy", () => {
    expect(removeOldProtocol(join(dir, ".adjutant"), ".adjutant/PRIME.md")).toBeNull();
  });
});

describe(".mcp.json", () => {
  const file = () => join(dir, ".mcp.json");
  const read = () => JSON.parse(readFileSync(file(), "utf-8")) as { mcpServers: Record<string, unknown> };

  it("should tell the server which folder the session runs in when init writes the file", () => {
    expect(initMcpJson(dir).status).toBe("created");

    expect(read().mcpServers["adjutant"]).toEqual(MCP_SERVER_ENTRY);
    expect(MCP_SERVER_ENTRY.headers["X-Project-Root"]).toBe("${PWD:-}");
  });

  it.each([
    ["is missing", {}],
    ["only works for agents that Adjutant started", { "X-Project-Root": "${ADJUTANT_PROJECT_ROOT:-}" }],
  ])("should be repaired when the folder header %s", (_case, headers) => {
    writeFileSync(
      file(),
      JSON.stringify({
        mcpServers: {
          other: { command: "other" },
          adjutant: { type: "http", url: "http://mac:4201/mcp", headers: { "X-Agent-Id": "treasurer", ...headers } },
        },
      }),
    );

    const result = upgradeMcpJson(dir);

    expect(result.status).toBe("created");
    expect(read().mcpServers).toEqual({
      other: { command: "other" },
      adjutant: {
        type: "http",
        url: "http://mac:4201/mcp",
        headers: { ...MCP_SERVER_ENTRY.headers, "X-Agent-Id": "treasurer" },
        headersHelper: MCP_SERVER_ENTRY.headersHelper,
      },
    });
  });

  it("should tell the server which Claude Code process connects, so it joins its session", () => {
    writeFileSync(
      file(),
      JSON.stringify({ mcpServers: { adjutant: { type: "http", url: "http://localhost:4201/mcp", headers: MCP_SERVER_ENTRY.headers } } }),
    );

    expect(upgradeMcpJson(dir)).toMatchObject({ status: "created", message: "updated headersHelper" });
    expect(read().mcpServers["adjutant"]).toEqual(MCP_SERVER_ENTRY);
    expect(MCP_SERVER_ENTRY.headersHelper).toBe(`printf '{"X-Claude-Pid":"%s"}' "$PPID"`);
  });

  it("should keep a folder that someone set by hand", () => {
    const headers = { ...MCP_SERVER_ENTRY.headers, "X-Project-Root": "/srv/bloomfolio" };
    writeFileSync(file(), JSON.stringify({ mcpServers: { adjutant: { ...MCP_SERVER_ENTRY, headers } } }));

    expect(upgradeMcpJson(dir)).toMatchObject({ status: "pass", message: "up to date" });
    expect(read().mcpServers["adjutant"]).toMatchObject({ headers });
  });

  it("should report an unreadable file instead of replacing it", () => {
    writeFileSync(file(), "{ not json");

    expect(upgradeMcpJson(dir).status).toBe("fail");
    expect(initMcpJson(dir).status).toBe("fail");
    expect(readFileSync(file(), "utf-8")).toBe("{ not json");
  });
});
