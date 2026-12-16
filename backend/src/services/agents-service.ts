/**
 * The agents the apps list: one for each open Claude Code session, as the plugin's hooks report
 * it, with what the agent itself reported over MCP.
 */

import { getEventBus } from "./event-bus.js";
import { getClaudeSessionService, type ClaudeSession } from "./claude-session-service.js";
import { getConnectedAgents } from "./mcp-server.js";
import { getAgentStatuses } from "./mcp-tools/status.js";
import { getPersonaService } from "./persona-service.js";
import type { CrewMember, CrewMemberStatus } from "../types/index.js";
import type { ServiceResult } from "../types/service-result.js";

/** @deprecated Use ServiceResult<T> from types/service-result.js */
export type AgentsServiceResult<T> = ServiceResult<T>;

/** How a session's status reads in the list of agents, which the iPhone app also reads. */
const SESSION_STATUS: Record<ClaudeSession["status"], CrewMemberStatus> = {
  working: "working",
  waiting: "blocked",
  finished: "idle",
  ended: "offline",
};

// ============================================================================
// Status Change Tracking
// ============================================================================

/** Previous agent statuses keyed by agent id (address). */
const previousStatuses = new Map<string, CrewMemberStatus>();

/**
 * Reset the status tracking cache (for testing).
 */
export function resetAgentStatusCache(): void {
  previousStatuses.clear();
}

/**
 * Compares current agent statuses against cached state and emits
 * agent:status_changed events for any differences.
 */
function emitStatusChanges(agents: CrewMember[]): void {
  const eventBus = getEventBus();

  for (const agent of agents) {
    const prev = previousStatuses.get(agent.id);
    if (prev !== undefined && prev !== agent.status) {
      const event: { agent: string; status: string; activity?: string } = {
        agent: agent.id,
        status: agent.status,
      };
      if (agent.currentTask) event.activity = agent.currentTask;
      eventBus.emit("agent:status_changed", event);
    }
    previousStatuses.set(agent.id, agent.status);
  }
}

// ============================================================================
// MCP Agent Merging
// ============================================================================

/**
 * Add what agents reported with set_status, and whether they are connected over MCP. A task an
 * agent named itself says more than the session's title, so it wins.
 */
function enrichWithMcpStatus(members: CrewMember[]): void {
  const statuses = getAgentStatuses();
  const connectedIds = new Set(getConnectedAgents().map((c) => c.agentId));

  for (const member of members) {
    member.isLive = connectedIds.has(member.id);
    const reported = statuses.get(member.id);
    if (!reported) continue;
    member.lastSeen = reported.updatedAt;
    if (reported.task) member.currentTask = reported.task;
  }
}

/**
 * Enriches crew members with persona linkage via PersonaService.
 * Looks up each member's name (callsign) and attaches personaId + personaSource.
 */
function enrichWithPersonaData(members: CrewMember[]): void {
  const service = getPersonaService();
  if (!service) return;

  for (const member of members) {
    try {
      const persona = service.getPersonaByCallsign(member.name);
      if (persona) {
        member.personaId = persona.id;
        member.personaSource = persona.source;
      }
    } catch {
      // Silently ignore per-member lookup failures
    }
  }
}

// ============================================================================
// Service Functions
// ============================================================================

/** One entry per name: a name can have more than one open session, and the newest one counts. */
function membersFromSessions(sessions: ClaudeSession[]): CrewMember[] {
  const byAgent = new Map<string, CrewMember>();
  for (const session of sessions) {
    if (session.status === "ended" || byAgent.has(session.agentId)) continue;
    const member: CrewMember = {
      id: session.agentId,
      name: session.agentId,
      type: "agent",
      project: session.projectName,
      status: SESSION_STATUS[session.status],
      sessionId: session.id,
      lastActivity: session.lastActivityAt,
    };
    if (session.title) member.currentTask = session.title;
    byAgent.set(session.agentId, member);
  }
  return [...byAgent.values()];
}

/**
 * The agents with an open Claude Code session, sorted by name. Emits agent:status_changed when a
 * status changed since the last call.
 */
export function getAgents(): Promise<AgentsServiceResult<CrewMember[]>> {
  try {
    // The list is newest activity first, so each name keeps its newest session.
    const members = membersFromSessions(getClaudeSessionService()?.list() ?? []);
    enrichWithMcpStatus(members);
    enrichWithPersonaData(members);
    members.sort((a, b) => a.name.localeCompare(b.name));
    emitStatusChanges(members);
    return Promise.resolve({ success: true, data: members });
  } catch (err) {
    return Promise.resolve({
      success: false,
      error: {
        code: "AGENTS_ERROR",
        message: err instanceof Error ? err.message : "Failed to list agents",
      },
    });
  }
}
