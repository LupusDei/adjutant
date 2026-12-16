/**
 * Who is behind an MCP connection: what the session is called, whether the user sits in front of
 * it, and which project it works in.
 *
 * All of it comes from headers. Claude Code sends the ones in `.mcp.json`, which
 * `cli/lib/mcp-config.ts` writes and explains.
 */

import { createHash, randomUUID } from "node:crypto";
import { basename } from "node:path";

import type { ProjectContext } from "../types/index.js";
import { logWarn } from "../utils/index.js";
import { projectAt } from "./project-folders.js";
import { getProject, listProjects, type Project } from "./projects-service.js";

export interface McpIdentity {
  /** MCP session id. A session that returns after a server restart still has its old one. */
  sessionId: string;
  /** The name that messages, tasks and questions from this session carry. */
  agentId: string;
  /**
   * Whether the session brought no name, so that `agentId` is made up. These are sessions the
   * user opened rather than agents. They come and go, and are not listed with the agents.
   */
  anonymous: boolean;
  /** Whether the user opened the session themselves, so they can be talked to right there. */
  attended: boolean;
  /** The project the session works in, if it is one that Adjutant knows. */
  projectContext?: ProjectContext | undefined;
  /**
   * The Claude Code process behind the connection. Its hooks report the same process, which is
   * how the connection finds the Claude session it belongs to (see `claude-session-service.ts`).
   */
  claudePid?: number | undefined;
}

/** Headers or query parameters of a request. */
type Params = Record<string, unknown>;

/** What `.mcp.json` sends as the agent name when nobody set one. */
const NO_NAME = "unknown";

/** A value the client really filled in. An unknown variable can arrive as a literal `${PWD}`. */
function read(params: Params, key: string): string | undefined {
  const value = params[key];
  return typeof value === "string" && value !== "" && !value.includes("${") ? value : undefined;
}

export function toProjectContext(project: Project): ProjectContext {
  return { projectId: project.id, projectName: project.name, projectPath: project.path };
}

/** The project a folder belongs to, if Adjutant knows it. */
export function projectContextAt(folder: string): ProjectContext | undefined {
  const project = projectAt(folder, listProjects().data ?? []);
  return project ? toProjectContext(project) : undefined;
}

/**
 * The project a session works in. Undefined when it doesn't say, or names one that Adjutant
 * doesn't know: a guess would file its tasks in somebody else's list.
 */
function resolveProject(query: Params, headers: Params): ProjectContext | undefined {
  const projectId = read(query, "projectId") ?? read(headers, "x-project-id");
  if (projectId !== undefined) {
    const project = getProject(projectId).data;
    if (!project) logWarn("MCP session names an unknown project", { projectId });
    return project ? toProjectContext(project) : undefined;
  }

  const folder = read(headers, "x-project-root");
  return folder === undefined ? undefined : projectContextAt(folder);
}

/** A name for a session without one, such as `bloomfolio-7f3a`. The same seed gives the same name. */
export function makeUpName(place: string, seed: string): string {
  const slug = place.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return `${slug || "session"}-${createHash("sha256").update(seed).digest("hex").slice(0, 4)}`;
}

/**
 * Work out who a request comes from.
 *
 * @param sessionId - The MCP session id of a session that returns. Leave it out for a new one.
 */
export function identifySession(
  query: Params,
  headers: Params,
  sessionId: string = randomUUID(),
): McpIdentity {
  const projectContext = resolveProject(query, headers);
  const name = [read(query, "agentId"), read(headers, "x-agent-id")].find(
    (candidate) => candidate !== undefined && candidate !== NO_NAME,
  );
  const desktopSession = read(headers, "x-claude-session");
  const place = projectContext?.projectName ?? basename(read(headers, "x-project-root") ?? "");
  const pid = Number(read(headers, "x-claude-pid"));

  return {
    sessionId,
    agentId: name ?? makeUpName(place, desktopSession ?? sessionId),
    anonymous: name === undefined,
    attended: name === undefined || desktopSession !== undefined,
    projectContext,
    ...(Number.isInteger(pid) && pid > 0 ? { claudePid: pid } : {}),
  };
}
