/**
 * Query MCP tools for Adjutant.
 *
 * Read-only tools that let agents understand system state:
 * - list_agents: List connected/known agents with status
 * - get_project_state: Open tasks, connected agents, and recent messages
 * - search_messages: Full-text search across the message store
 */

import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { getConnectedAgents, getProjectContextBySession } from "../mcp-server.js";
import { getFleetRoster } from "../agent-roster.js";
import type { MessageStore } from "../message-store.js";
import type { TaskService } from "../task-service.js";
import type { OpenTaskCounts } from "../../types/tasks.js";

// ============================================================================
// Types
// ============================================================================

interface AgentInfo {
  agentId: string;
  status: string;
  connectedAt?: string | undefined;
  sessionId?: string | undefined;
  currentTask?: string | undefined;
  lastActivity?: string | undefined;
  /** adj-pyhm4: whether the agent has a LIVE MCP connection (vs. last-known/stale). */
  isLive?: boolean | undefined;
  /** adj-pyhm4: ISO timestamp of the last known status transition. */
  lastSeen?: string | undefined;
  /** adj-xugvt: "tmux" (local session) or "mcp" (connection only). */
  transport?: string | undefined;
  /** adj-xugvt: whether direct_message prompt injection is possible at all. */
  injectable?: boolean | undefined;
}

// ============================================================================
// Tool registration
// ============================================================================

export function registerQueryTools(
  server: McpServer,
  store: MessageStore,
  taskService: Pick<TaskService, "countOpenByProject">,
): void {
  registerListAgents(server);
  registerGetProjectState(server, store, taskService);
  registerSearchMessages(server, store);
}

// ============================================================================
// list_agents
// ============================================================================

function registerListAgents(server: McpServer): void {
  server.tool(
    "list_agents",
    "List the agents Adjutant knows, with their status, what they are working on and whether they are connected right now.",
    {
      status: z
        .enum(["active", "idle", "all"])
        .optional()
        .default("all")
        .describe("Filter agents by status"),
    },
    async ({ status }) => {
      // adj-xugvt: ONE roster for the fleet. This handler used to do its own
      // merge of getConnectedAgents() + getAgents() while GET /api/agents served
      // the tmux-derived listing alone — so the two disagreed about who exists,
      // and a coordinator reading one made different decisions from a dashboard
      // reading the other. Both now read `getFleetRoster()`, which also drops
      // the anonymous sessions that were being promoted to first-class agents here.
      const roster = await getFleetRoster();

      let agents: AgentInfo[] = roster.map((entry) => ({
        agentId: entry.id,
        status: entry.status,
        currentTask: entry.currentTask,
        sessionId: entry.sessionId,
        connectedAt: entry.connectedAt,
        lastActivity: entry.lastActivity,
        // adj-pyhm4: stale-vs-live markers, so the coordinator sees the true
        // roster (last-known status flagged stale) after a backend restart.
        isLive: entry.isLive,
        lastSeen: entry.lastSeen,
        // adj-xugvt: how this agent is reachable, and whether a prompt can be
        // injected into a local session. An MCP-only agent is messageable via
        // send_message but NOT injectable via direct_message.
        transport: entry.transport,
        injectable: entry.injectable,
      }));

      // Apply status filter
      if (status === "active") {
        agents = agents.filter(
          (a) => a.status === "working" || a.status === "blocked" || a.status === "stuck",
        );
      } else if (status === "idle") {
        agents = agents.filter((a) => a.status === "idle");
      }

      return {
        content: [{ type: "text" as const, text: JSON.stringify({ agents, count: agents.length }) }],
      };
    },
  );
}

// ============================================================================
// get_project_state
// ============================================================================

/** Open tasks in one project, or across every project when no project is given. */
function openTaskCounts(
  taskService: Pick<TaskService, "countOpenByProject">,
  projectId: string | undefined,
): OpenTaskCounts {
  const byProject = taskService.countOpenByProject();
  if (projectId !== undefined) return byProject.get(projectId) ?? { todo: 0, inProgress: 0 };

  const total: OpenTaskCounts = { todo: 0, inProgress: 0 };
  for (const counts of byProject.values()) {
    total.todo += counts.todo;
    total.inProgress += counts.inProgress;
  }
  return total;
}

function registerGetProjectState(
  server: McpServer,
  store: MessageStore,
  taskService: Pick<TaskService, "countOpenByProject">,
): void {
  server.tool(
    "get_project_state",
    "Open tasks in your project (every project when your session has none), plus connected agents and recent messages fleet-wide",
    {},
    async (_args, extra) => {
      // An agent can be connected more than once.
      const connectedAgents = new Set(getConnectedAgents().map((c) => c.agentId)).size;

      const projectId = extra.sessionId ? getProjectContextBySession(extra.sessionId)?.projectId : undefined;

      // Recent messages (last 24h)
      const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
      const recentMsgs = store.getMessages({ after: since });
      const recentMessages = recentMsgs.length;

      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify({
              projectId: projectId ?? null,
              openTasks: openTaskCounts(taskService, projectId),
              connectedAgents,
              recentMessages,
            }),
          },
        ],
      };
    },
  );
}

// ============================================================================
// search_messages
// ============================================================================

function registerSearchMessages(server: McpServer, store: MessageStore): void {
  server.tool(
    "search_messages",
    "Search all stored messages, newest first.",
    {
      query: z.string().describe("Words that all have to be in the message. The beginning of a word is enough."),
      agentId: z.string().optional().describe("Filter to specific agent"),
      limit: z.number().optional().default(20).describe("Max results"),
    },
    async ({ query, agentId, limit }) => {
      const effectiveLimit = limit ?? 20;
      const results = store.searchMessages(query, { agentId, limit: effectiveLimit });

      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify({ results, count: results.length }),
          },
        ],
      };
    },
  );
}
