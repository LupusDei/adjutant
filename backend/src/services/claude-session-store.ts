/** The `claude_sessions` table. Only `claude-session-service.ts` writes to it. */

import type Database from "better-sqlite3";

export type ClaudeSessionStatus = "working" | "waiting" | "finished" | "ended";

export interface ClaudeSessionRecord {
  /** Claude Code's session id. */
  id: string;
  /** The name the session has in Adjutant. */
  agentId: string;
  projectId: string | null;
  cwd: string;
  /** The first prompt, until something better is known. */
  title: string | null;
  status: ClaudeSessionStatus;
  /** The Claude Code process. Its MCP connection reports the same one. */
  pid: number | null;
  /** The conversation in the Claude desktop app, when the session runs there. */
  hostSessionId: string | null;
  /** The Remote Control session, while it is on. */
  remoteSessionId: string | null;
  startedAt: string;
  lastActivityAt: string;
  endedAt: string | null;
}

interface Row {
  id: string;
  agent_id: string;
  project_id: string | null;
  cwd: string;
  title: string | null;
  status: ClaudeSessionStatus;
  pid: number | null;
  host_session_id: string | null;
  remote_session_id: string | null;
  started_at: string;
  last_activity_at: string;
  ended_at: string | null;
}

function toRecord(row: Row): ClaudeSessionRecord {
  return {
    id: row.id,
    agentId: row.agent_id,
    projectId: row.project_id,
    cwd: row.cwd,
    title: row.title,
    status: row.status,
    pid: row.pid,
    hostSessionId: row.host_session_id,
    remoteSessionId: row.remote_session_id,
    startedAt: row.started_at,
    lastActivityAt: row.last_activity_at,
    endedAt: row.ended_at,
  };
}

export interface ClaudeSessionStore {
  get(id: string): ClaudeSessionRecord | undefined;
  /** Sessions that haven't ended, newest activity first. */
  listOpen(): ClaudeSessionRecord[];
  /** Every session whose activity is newer than `since`, newest first. */
  listSince(since: string): ClaudeSessionRecord[];
  /** The open session of a Claude Code process. */
  openForPid(pid: number): ClaudeSessionRecord | undefined;
  save(record: ClaudeSessionRecord): void;
}

export function createClaudeSessionStore(db: Database.Database): ClaudeSessionStore {
  const getStmt = db.prepare<[string], Row>("SELECT * FROM claude_sessions WHERE id = ?");
  const openStmt = db.prepare<[], Row>(
    "SELECT * FROM claude_sessions WHERE status != 'ended' ORDER BY last_activity_at DESC",
  );
  const sinceStmt = db.prepare<[string], Row>(
    "SELECT * FROM claude_sessions WHERE last_activity_at >= ? ORDER BY last_activity_at DESC",
  );
  const pidStmt = db.prepare<[number], Row>(
    "SELECT * FROM claude_sessions WHERE pid = ? AND status != 'ended' ORDER BY last_activity_at DESC LIMIT 1",
  );
  const saveStmt = db.prepare(`
    INSERT INTO claude_sessions (id, agent_id, project_id, cwd, title, status, pid, host_session_id,
      remote_session_id, started_at, last_activity_at, ended_at)
    VALUES (@id, @agentId, @projectId, @cwd, @title, @status, @pid, @hostSessionId,
      @remoteSessionId, @startedAt, @lastActivityAt, @endedAt)
    ON CONFLICT(id) DO UPDATE SET agent_id = @agentId, project_id = @projectId, cwd = @cwd,
      title = @title, status = @status, pid = @pid, host_session_id = @hostSessionId,
      remote_session_id = @remoteSessionId, last_activity_at = @lastActivityAt, ended_at = @endedAt
  `);

  return {
    get: (id) => {
      const row = getStmt.get(id);
      return row ? toRecord(row) : undefined;
    },
    listOpen: () => openStmt.all().map(toRecord),
    listSince: (since) => sinceStmt.all(since).map(toRecord),
    openForPid: (pid) => {
      const row = pidStmt.get(pid);
      return row ? toRecord(row) : undefined;
    },
    save: (record) => {
      saveStmt.run(record);
    },
  };
}
