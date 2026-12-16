/**
 * The fleet roster — ONE answer to "who exists" (adj-xugvt).
 *
 * THE BUG THIS CLOSES. Two listings answered different questions and neither
 * said which:
 *   - `GET /api/agents` was built from tmux + bridge sessions: "who did this box
 *     spawn, and can it type into them".
 *   - MCP `list_agents` merged that with the live MCP connection map: "which
 *     identities are connected", wherever they happen to run.
 * On 2026-09-02 a Grok-hosted agent ("Adjudicator") connected over MCP and
 * messaged the coordinator. `list_agents` showed it; `GET /api/agents` did not;
 * `direct_message` answered "No agent named 'Adjudicator'" — an existence claim
 * drawn from the tmux-shaped roster, about an agent that was demonstrably there.
 * The coordinator believed the tool and reported the agent unreachable. The same
 * divergence with the sign flipped produced phantoms: connections without a name
 * of their own, listed as live agents.
 *
 * THE DISTINCTION, MADE EXPLICIT. An agent IDENTITY (something that exists in
 * the fleet and can be messaged) is not a SESSION that Adjutant hands messages
 * to. Every entry carries both facts as data:
 *   - `transport`  — "claude": a Claude Code session that reports through the
 *                    plugin's hooks, which get it its messages; "mcp": a
 *                    connection only, which reads its messages itself
 *   - `injectable` — whether Adjutant hands messages to the session
 *                    (`direct_message`)
 *
 * ANONYMOUS SESSIONS ARE NOT AGENTS. They remain fully tracked as MCP connections
 * (and reaped as such) but are never promoted to roster entries — they polluted
 * exactly the census a coordinator reads to decide whether to spawn.
 */

import { getAgents } from "./agents-service.js";
import { getConnectedAgents } from "./mcp-server.js";
import { getAgentStatuses } from "./mcp-tools/status.js";
import type { CrewMember, CrewMemberStatus } from "../types/index.js";

/** How the fleet can reach an agent. */
export type AgentTransport =
  /** A Claude Code session that reports through the plugin's hooks: they hand it its messages. */
  | "claude"
  /** A live MCP connection with no such session: it has to read its messages itself. */
  | "mcp";

export interface RosterEntry extends CrewMember {
  /** When the agent's live MCP connection was established, if it has one. */
  connectedAt?: string;
  transport: AgentTransport;
  /**
   * Whether Adjutant hands messages to this agent's session. False for every
   * MCP-only agent — `send_message` is the transport for those, and callers
   * must say so instead of claiming the agent does not exist.
   */
  injectable: boolean;
}

const MCP_STATUS_TO_CREW: Record<string, CrewMemberStatus> = {
  working: "working",
  blocked: "blocked",
  idle: "idle",
  done: "idle",
};

/**
 * Every agent the fleet knows about, from every transport, once.
 *
 * Never throws and never returns a partial view silently: if the sessions
 * cannot be read, connected agents are still reported. Losing the local listing
 * must not be reported as "those agents do not exist" — that mistake is the
 * whole point of this module.
 */
export async function getFleetRoster(): Promise<RosterEntry[]> {
  let sessionAgents: CrewMember[] = [];
  try {
    const result = await getAgents();
    sessionAgents = result.success && result.data ? result.data : [];
  } catch {
    sessionAgents = [];
  }

  const connections = getConnectedAgents().filter((c) => !c.anonymous);
  const connectionByAgent = new Map(connections.map((c) => [c.agentId, c]));
  const statuses = getAgentStatuses();

  const roster = new Map<string, RosterEntry>();

  // 1. Agents with a Claude session. These keep everything agents-service
  //    computed (status, title, persona) and gain the time they connected.
  for (const member of sessionAgents) {
    const conn = connectionByAgent.get(member.id) ?? connectionByAgent.get(member.name);
    roster.set(member.id, {
      ...member,
      ...(conn ? { connectedAt: conn.connectedAt.toISOString() } : {}),
      transport: "claude",
      injectable: true,
    });
  }

  // 2. Identities that are connected but have no Claude session reporting —
  //    agents started before the plugin had hooks, off-platform clients (Grok,
  //    anything speaking MCP).
  for (const conn of connections) {
    if (roster.has(conn.agentId)) continue;

    const reported = statuses.get(conn.agentId);
    roster.set(conn.agentId, {
      id: conn.agentId,
      name: conn.agentId,
      type: "agent",
      project: conn.projectContext?.projectName ?? null,
      status: reported ? (MCP_STATUS_TO_CREW[reported.status] ?? "idle") : "idle",
      ...(reported?.task !== undefined ? { currentTask: reported.task } : {}),
      sessionId: conn.sessionId,
      connectedAt: conn.connectedAt.toISOString(),
      isLive: true,
      lastSeen: reported?.updatedAt ?? conn.connectedAt.toISOString(),
      transport: "mcp",
      injectable: false,
    });
  }

  return Array.from(roster.values());
}
