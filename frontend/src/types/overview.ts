/** Agent info from the overview endpoint. */
export interface AgentOverview {
  id: string;
  name: string;
  status: string;
  project: string | null;
  /** What the agent says it is doing. */
  currentTask: string | null;
  unreadCount: number;
  sessionId: string | null;
  cost: number | null;
  contextPercent: number | null;
  /** Linked persona ID (if agent has a persona) */
  personaId?: string;
  /** Persona source: "hand-crafted" or "self-generated" */
  personaSource?: string;
}

/** Unread message summary from the overview endpoint. */
export interface OverviewUnreadSummary {
  agentId: string;
  unreadCount: number;
  latestBody: string;
}

/** Response from GET /api/overview: every project, agent and unread message. */
export interface GlobalOverview {
  projects: { id: string; name: string; path: string }[];
  agents: AgentOverview[];
  unreadMessages: OverviewUnreadSummary[];
}
