-- Claude Code sessions on this computer, as their hooks report them.
--
-- The user starts and steers sessions in the Claude apps. The plugin's hooks tell Adjutant when a
-- session starts, works, waits for the user, stops and ends, so Adjutant can list them and pass
-- messages to them. `id` is Claude Code's own session id.
--
-- `agent_id` is the name the session has in Adjutant: messages, tasks and questions carry it, and
-- its MCP connection is tied to it through `pid`, the Claude Code process both of them report.

CREATE TABLE IF NOT EXISTS claude_sessions (
  id                TEXT PRIMARY KEY,
  agent_id          TEXT NOT NULL,
  project_id        TEXT,
  cwd               TEXT NOT NULL,
  title             TEXT,
  status            TEXT NOT NULL CHECK (status IN ('working', 'waiting', 'finished', 'ended')),
  pid               INTEGER,
  host_session_id   TEXT,
  remote_session_id TEXT,
  started_at        TEXT NOT NULL,
  last_activity_at  TEXT NOT NULL,
  ended_at          TEXT
);

CREATE INDEX IF NOT EXISTS idx_claude_sessions_agent ON claude_sessions(agent_id);
CREATE INDEX IF NOT EXISTS idx_claude_sessions_pid ON claude_sessions(pid) WHERE status != 'ended';
