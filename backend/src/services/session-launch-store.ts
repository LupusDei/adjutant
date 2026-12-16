/**
 * The tables of migration 044: the sessions Adjutant started, the Claude session ids each of them
 * had, and the personas that sessions the user started have taken on.
 */

import type Database from "better-sqlite3";

/** How a session asks before Claude acts: `ask` is Claude Code's `default` mode. */
export type PermissionMode = "ask" | "auto" | "bypass";

export type LaunchStatus = "starting" | "running" | "failed" | "stopped";

export interface LaunchRecord {
  id: string;
  tmuxSession: string;
  /** The name the session has in Adjutant (`ADJUTANT_AGENT_ID`). */
  agentId: string;
  projectId: string;
  personaId: string | null;
  permissionMode: PermissionMode;
  /** The Claude session it continued, if it did. */
  resumedSession: string | null;
  status: LaunchStatus;
  /** Why it failed, in words for the user. */
  problem: string | null;
  startedAt: string;
  endedAt: string | null;
}

interface LaunchRow {
  id: string;
  tmux_session: string;
  agent_id: string;
  project_id: string;
  persona_id: string | null;
  permission_mode: PermissionMode;
  resumed_session: string | null;
  status: LaunchStatus;
  problem: string | null;
  started_at: string;
  ended_at: string | null;
}

function toLaunch(row: LaunchRow): LaunchRecord {
  return {
    id: row.id,
    tmuxSession: row.tmux_session,
    agentId: row.agent_id,
    projectId: row.project_id,
    personaId: row.persona_id,
    permissionMode: row.permission_mode,
    resumedSession: row.resumed_session,
    status: row.status,
    problem: row.problem,
    startedAt: row.started_at,
    endedAt: row.ended_at,
  };
}

export interface PersonaHolder {
  /** The name the session has without the persona. */
  ownAgentId: string;
  personaId: string;
}

export interface SessionLaunchStore {
  saveLaunch(launch: LaunchRecord): void;
  getLaunch(id: string): LaunchRecord | undefined;
  /** Launches that are still starting. */
  listStarting(): LaunchRecord[];
  /** Record that a launch's Claude Code reported this session id. */
  linkSession(launchId: string, sessionId: string, at: string): void;
  /** The launch a Claude session belongs to. */
  launchOfSession(sessionId: string): LaunchRecord | undefined;
  /** The newest session id that a launch reported. */
  latestSessionOf(launchId: string): string | undefined;
  /** The newest session that a launch with this persona had in this project. */
  lastConversation(personaId: string, projectId: string): { sessionId: string; at: string } | undefined;
  /** The newest session of a persona in each project it was started in. */
  conversationsOf(personaId: string): { projectId: string; sessionId: string; at: string }[];
  /** Whether a launch with this persona is still starting. */
  isStarting(personaId: string): boolean;

  holderByOwnName(ownAgentId: string): PersonaHolder | undefined;
  holderOfPersona(personaId: string): PersonaHolder | undefined;
  /** Give a persona to a session, taking it from whichever session had it. */
  setHolder(holder: PersonaHolder, at: string): void;
  removeHolder(ownAgentId: string): void;
  removeHolderOfPersona(personaId: string): void;
}

export function createSessionLaunchStore(db: Database.Database): SessionLaunchStore {
  const saveLaunch = db.prepare(`
    INSERT INTO claude_launches (id, tmux_session, agent_id, project_id, persona_id, permission_mode,
      resumed_session, status, problem, started_at, ended_at)
    VALUES (@id, @tmuxSession, @agentId, @projectId, @personaId, @permissionMode, @resumedSession,
      @status, @problem, @startedAt, @endedAt)
    ON CONFLICT(id) DO UPDATE SET status = @status, problem = @problem, ended_at = @endedAt
  `);
  const getLaunch = db.prepare<[string], LaunchRow>("SELECT * FROM claude_launches WHERE id = ?");
  const listStarting = db.prepare<[], LaunchRow>("SELECT * FROM claude_launches WHERE status = 'starting'");
  const linkSession = db.prepare(
    // A resumed session belongs to the launch that resumed it.
    `INSERT INTO claude_launch_sessions (session_id, launch_id, linked_at) VALUES (?, ?, ?)
     ON CONFLICT(session_id) DO UPDATE SET launch_id = excluded.launch_id, linked_at = excluded.linked_at
     WHERE launch_id != excluded.launch_id`,
  );
  const launchOfSession = db.prepare<[string], LaunchRow>(`
    SELECT l.* FROM claude_launches l JOIN claude_launch_sessions s ON s.launch_id = l.id
    WHERE s.session_id = ?
  `);
  const latestSessionOf = db.prepare<[string], { session_id: string }>(
    "SELECT session_id FROM claude_launch_sessions WHERE launch_id = ? ORDER BY linked_at DESC, rowid DESC LIMIT 1",
  );
  const lastConversation = db.prepare<[string, string], { session_id: string; linked_at: string }>(`
    SELECT s.session_id, s.linked_at FROM claude_launch_sessions s
    JOIN claude_launches l ON l.id = s.launch_id
    WHERE l.persona_id = ? AND l.project_id = ?
    ORDER BY s.linked_at DESC, s.rowid DESC LIMIT 1
  `);
  // SQLite takes the other columns from the row with the maximum.
  const conversationsOf = db.prepare<[string], { project_id: string; session_id: string; at: string }>(`
    SELECT l.project_id, s.session_id, MAX(s.linked_at) AS at FROM claude_launch_sessions s
    JOIN claude_launches l ON l.id = s.launch_id
    WHERE l.persona_id = ? GROUP BY l.project_id ORDER BY at DESC
  `);
  const isStarting = db.prepare<[string], { n: number }>(
    "SELECT COUNT(*) AS n FROM claude_launches WHERE persona_id = ? AND status = 'starting'",
  );
  const holderByOwnName = db.prepare<[string], { own_agent_id: string; persona_id: string }>(
    "SELECT own_agent_id, persona_id FROM persona_holders WHERE own_agent_id = ?",
  );
  const holderOfPersona = db.prepare<[string], { own_agent_id: string; persona_id: string }>(
    "SELECT own_agent_id, persona_id FROM persona_holders WHERE persona_id = ?",
  );
  const removeHolder = db.prepare("DELETE FROM persona_holders WHERE own_agent_id = ?");
  const removeHolderOfPersona = db.prepare("DELETE FROM persona_holders WHERE persona_id = ?");
  const insertHolder = db.prepare(
    "INSERT INTO persona_holders (own_agent_id, persona_id, assigned_at) VALUES (?, ?, ?)",
  );
  const setHolder = db.transaction((holder: PersonaHolder, at: string) => {
    removeHolderOfPersona.run(holder.personaId);
    removeHolder.run(holder.ownAgentId);
    insertHolder.run(holder.ownAgentId, holder.personaId, at);
  });

  const toHolder = (row: { own_agent_id: string; persona_id: string } | undefined): PersonaHolder | undefined =>
    row ? { ownAgentId: row.own_agent_id, personaId: row.persona_id } : undefined;

  return {
    saveLaunch: (launch) => {
      saveLaunch.run(launch);
    },
    getLaunch: (id) => {
      const row = getLaunch.get(id);
      return row ? toLaunch(row) : undefined;
    },
    listStarting: () => listStarting.all().map(toLaunch),
    linkSession: (launchId, sessionId, at) => {
      linkSession.run(sessionId, launchId, at);
    },
    launchOfSession: (sessionId) => {
      const row = launchOfSession.get(sessionId);
      return row ? toLaunch(row) : undefined;
    },
    latestSessionOf: (launchId) => latestSessionOf.get(launchId)?.session_id,
    lastConversation: (personaId, projectId) => {
      const row = lastConversation.get(personaId, projectId);
      return row ? { sessionId: row.session_id, at: row.linked_at } : undefined;
    },
    conversationsOf: (personaId) =>
      conversationsOf.all(personaId).map((row) => ({ projectId: row.project_id, sessionId: row.session_id, at: row.at })),
    isStarting: (personaId) => (isStarting.get(personaId)?.n ?? 0) > 0,
    holderByOwnName: (ownAgentId) => toHolder(holderByOwnName.get(ownAgentId)),
    holderOfPersona: (personaId) => toHolder(holderOfPersona.get(personaId)),
    setHolder: (holder, at) => {
      setHolder(holder, at);
    },
    removeHolder: (ownAgentId) => {
      removeHolder.run(ownAgentId);
    },
    removeHolderOfPersona: (personaId) => {
      removeHolderOfPersona.run(personaId);
    },
  };
}
