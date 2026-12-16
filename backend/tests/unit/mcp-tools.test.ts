import { beforeAll, describe, expect, it } from "vitest";
import type { Tool } from "@modelcontextprotocol/sdk/types.js";

import { listAllTools } from "../helpers/mcp-tools.js";

/** The texts of a tool that an agent reads: its own description and those of its parameters. */
function textsOf(tool: Tool): string {
  return JSON.stringify([tool.description, tool.inputSchema]);
}

describe("the MCP tools", () => {
  let tools: Tool[];

  beforeAll(async () => {
    tools = await listAllTools();
  });

  // Claude Code searches tools by name and description before it loads them, so a tool without
  // a description is hard to find and easy to misuse.
  it("should all say what they do", () => {
    expect(tools.length).toBeGreaterThan(50);
    expect(tools.filter((tool) => (tool.description ?? "").length < 20).map((tool) => tool.name)).toEqual([]);
  });

  it("should use words that an agent in any project understands", () => {
    const jargon = /\badj-\w+|\bthe General\b|\bCommander\b|\bbeads?\b|\bConstitution\b|mayor\//;

    expect(tools.filter((tool) => jargon.test(textsOf(tool))).map((tool) => tool.name)).toEqual([]);
  });
});
