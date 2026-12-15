-- Adjutant's built-in task tracker (replaces the external beads / Dolt issue tracker).
--
-- One table. A task has a status, a priority, an optional assignee and an optional
-- parent; one level of subtasks is the only hierarchy. No epics, no issue types,
-- no dependency graph.
--
-- `seq` is the autoincrement source for the public id (`T-<seq>`). AUTOINCREMENT
-- guarantees a deleted task's number is never handed out again, so an id quoted
-- in chat history can never silently start meaning a different task.

CREATE TABLE IF NOT EXISTS tasks (
  seq          INTEGER PRIMARY KEY AUTOINCREMENT,
  id           TEXT NOT NULL UNIQUE,
  project_id   TEXT NOT NULL,
  parent_id    TEXT REFERENCES tasks(id) ON DELETE CASCADE,
  title        TEXT NOT NULL CHECK (length(title) > 0),
  description  TEXT NOT NULL DEFAULT '',
  status       TEXT NOT NULL DEFAULT 'todo'   CHECK (status IN ('todo', 'in_progress', 'done')),
  priority     TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('high', 'normal', 'low')),
  assignee     TEXT,
  created_by   TEXT NOT NULL DEFAULT 'user',
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  completed_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_tasks_project_status ON tasks(project_id, status);
CREATE INDEX IF NOT EXISTS idx_tasks_parent ON tasks(parent_id);
CREATE INDEX IF NOT EXISTS idx_tasks_assignee ON tasks(assignee);
