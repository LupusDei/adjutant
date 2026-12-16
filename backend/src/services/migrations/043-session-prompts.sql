-- What Claude Code sessions ask the user: permission to use a tool, or a question with options
-- (AskUserQuestion). The plugin's PermissionRequest hook passes each one here, so the user can
-- answer it in Adjutant, and waits for the answer.
--
-- The tool's full input is not kept, since a command can hold a secret. `summary` is a short,
-- redacted text to show, and `input_key` a hash of the input that recognizes the same call when the
-- session reports that it ran (PostToolUse). `question_input` is the AskUserQuestion input, which
-- the answer has to echo; it holds only the questions. `suggestions` are the "always allow"
-- choices Claude Code offered; they are cleared once the prompt is settled.
--
-- `status`: pending (waits for an answer), answered (answered in Adjutant), resolved (answered
-- somewhere else, or the session moved on, ended or stopped asking).

CREATE TABLE IF NOT EXISTS session_prompts (
  id                  TEXT PRIMARY KEY,
  session_id          TEXT NOT NULL,
  agent_id            TEXT NOT NULL,
  project_id          TEXT,
  kind                TEXT NOT NULL CHECK (kind IN ('permission', 'question')),
  tool_name           TEXT NOT NULL,
  summary             TEXT NOT NULL,
  description         TEXT,
  input_key           TEXT NOT NULL,
  question_input      TEXT,
  suggestions         TEXT,
  permission_mode     TEXT,
  started_by_adjutant INTEGER NOT NULL DEFAULT 0,
  status              TEXT NOT NULL CHECK (status IN ('pending', 'answered', 'resolved')),
  outcome             TEXT,
  decision            TEXT,
  created_at          TEXT NOT NULL,
  resolved_at         TEXT
);

CREATE INDEX IF NOT EXISTS idx_session_prompts_pending ON session_prompts(session_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_session_prompts_created ON session_prompts(created_at);
