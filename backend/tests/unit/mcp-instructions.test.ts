import { describe, expect, it } from "vitest";

import { sessionInstructions } from "../../src/services/mcp-instructions.js";
import { listAllTools } from "../helpers/mcp-tools.js";

/** Tool names a text mentions: `like_this` on its own, or like_this(…) as a call. */
function mentionedTools(text: string): string[] {
  const names = [...text.matchAll(/`([a-z]+(?:_[a-z]+)+)`|\b([a-z]+(?:_[a-z]+)+)\(/g)];
  return [...new Set(names.map((m) => m[1] ?? m[2] ?? ""))];
}

const forAgent = sessionInstructions({ agentId: "raynor", attended: false });
const forSession = sessionInstructions({ agentId: "bloomfolio-7f3a", attended: true });

describe("sessionInstructions", () => {
  const both: [string, string][] = [
    ["an agent that Adjutant started", forAgent],
    ["a session the user opened", forSession],
  ];

  it("should tell an agent who it is and how to reach the user when nobody is at its terminal", () => {
    expect(forAgent).toContain("You are raynor.");
    expect(forAgent).toContain('send_message({ to: "user", body })');
    expect(forAgent).toContain("file_question({");
    expect(forAgent).toContain('category: "action_required"');
    expect(forAgent).toContain("AskUserQuestion");
    expect(forAgent).toContain("set_status({ status, task })");
  });

  it("should send a session back to the conversation when the user is right there", () => {
    expect(forSession).toContain("talk to them here");
    expect(forSession).toContain("`bloomfolio-7f3a`");
    expect(forSession).not.toContain("AskUserQuestion");
    expect(forSession).not.toContain("set_status");
  });

  it.each(both)("should explain the task list to %s", (_audience, text) => {
    expect(text).toContain("list_tasks");
    expect(text).toContain("complete_task");
  });

  it.each(both)("should only name tools that exist when addressing %s", async (_audience, text) => {
    const tools = (await listAllTools()).map((tool) => tool.name);

    expect(mentionedTools(text).length).toBeGreaterThan(5);
    expect(mentionedTools(text).filter((name) => !tools.includes(name))).toEqual([]);
  });

  // Claude Code cuts a server's instructions off at 4,096 characters (measured with 2.1.329).
  // Every session pays for this text, so it should stay well below that anyway.
  it.each(both)("should stay short when addressing %s", (_audience, text) => {
    expect(text.length).toBeLessThanOrEqual(3000);
  });

  it.each(both)("should leave no placeholder behind when addressing %s", (_audience, text) => {
    expect(text).not.toMatch(/\{\{|\}\}/);
  });
});
