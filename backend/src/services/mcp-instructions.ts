/**
 * What Adjutant tells a session when it connects.
 *
 * The text travels in the MCP handshake. That way it is always current, needs nothing installed
 * in the project, and only reaches sessions that can act on it. It is the same for every tool
 * that speaks MCP, and Claude Code shows it to the model again after it compacted the context.
 *
 * Edit it in `src/data/instructions/`. Keep it short, because every session pays for it, and
 * leave how a tool works to the tool's own description.
 */

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import type { McpIdentity } from "./mcp-identity.js";

const TEXTS_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "data", "instructions");

function read(name: string): string {
  return readFileSync(join(TEXTS_DIR, `${name}.md`), "utf-8");
}

/**
 * The instructions for one session.
 *
 * Nobody watches the terminal of an agent that Adjutant started, so it is told to reach the user
 * through Adjutant. In a session the user opened, they are right there.
 */
export function sessionInstructions(session: Pick<McpIdentity, "agentId" | "attended">): string {
  const introduction = read(session.attended ? "session" : "agent").replaceAll("{{name}}", session.agentId);
  return `${introduction}\n${read("tools")}`;
}
