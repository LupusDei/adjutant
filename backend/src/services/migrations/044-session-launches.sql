-- Claude Code sessions that Adjutant starts, and personas that sessions take on.
--
-- Adjutant starts a session by running `claude --remote-control` in the project's folder, in a tmux
-- session of its own (session-launcher.ts). `claude_launches` remembers each start: with which
-- persona and permission mode, and the tmux session, so that it can be stopped again.
--
-- A launch can see more than one Claude session id: clearing the conversation starts a new one in
-- the same process. `claude_launch_sessions` keeps each, and the newest of a persona in a project is
-- the conversation that "continue the last conversation" resumes.
--
-- `persona_holders` is for sessions the user started: such a session keeps the name it was given
-- (`own_agent_id`, made up from its folder and conversation), and goes by its persona's name while
-- it has one. A persona has at most one of them.

CREATE TABLE IF NOT EXISTS claude_launches (
  id               TEXT PRIMARY KEY,
  tmux_session     TEXT NOT NULL,
  agent_id         TEXT NOT NULL,
  project_id       TEXT NOT NULL,
  persona_id       TEXT,
  permission_mode  TEXT NOT NULL CHECK (permission_mode IN ('ask', 'auto', 'bypass')),
  resumed_session  TEXT,
  status           TEXT NOT NULL CHECK (status IN ('starting', 'running', 'failed', 'stopped')),
  problem          TEXT,
  started_at       TEXT NOT NULL,
  ended_at         TEXT
);

CREATE INDEX IF NOT EXISTS idx_claude_launches_persona ON claude_launches(persona_id, project_id);

CREATE TABLE IF NOT EXISTS claude_launch_sessions (
  session_id  TEXT PRIMARY KEY,
  launch_id   TEXT NOT NULL REFERENCES claude_launches(id),
  linked_at   TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_claude_launch_sessions_launch ON claude_launch_sessions(launch_id);

CREATE TABLE IF NOT EXISTS persona_holders (
  own_agent_id  TEXT PRIMARY KEY,
  persona_id    TEXT NOT NULL UNIQUE,
  assigned_at   TEXT NOT NULL
);
