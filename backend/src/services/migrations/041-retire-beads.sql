-- Retire the beads vocabulary from the schema.
--
-- Several tables carried a reference to "the bead an agent was working on". Those
-- references now point at tasks (see 040-tasks.sql), so the columns are renamed to
-- match. RENAME COLUMN only rewrites schema text — it does not touch row data — so
-- this is cheap even on a large database. Existing values are kept as-is: an old
-- bead id is simply a reference to a task that no longer exists.

-- Timeline events
ALTER TABLE events RENAME COLUMN bead_id TO task_id;
DROP INDEX IF EXISTS idx_events_bead;
CREATE INDEX IF NOT EXISTS idx_events_task ON events(task_id);
UPDATE events SET event_type = 'task_updated'   WHERE event_type = 'bead_updated';
UPDATE events SET event_type = 'task_completed' WHERE event_type = 'bead_closed';

-- Per-task cost attribution
ALTER TABLE agent_costs RENAME COLUMN bead_id TO task_id;
DROP INDEX IF EXISTS idx_agent_costs_bead;
CREATE INDEX IF NOT EXISTS idx_agent_costs_task ON agent_costs(task_id);

-- Question triage, agent status snapshots, spawn history
ALTER TABLE agent_questions RENAME COLUMN bead_id TO task_id;
ALTER TABLE agent_status RENAME COLUMN bead_id TO task_id;
ALTER TABLE adjutant_spawn_history RENAME COLUMN bead_id TO task_id;

-- Agent profiles: both pointers were written but never read.
ALTER TABLE adjutant_agent_profiles DROP COLUMN current_bead_id;
ALTER TABLE adjutant_agent_profiles DROP COLUMN last_epic_id;

-- Session retrospectives. The failure count and average time were derived from decision
-- log entries nothing ever wrote, so every row holds 0 / NULL.
ALTER TABLE adjutant_retrospectives RENAME COLUMN beads_closed TO tasks_completed;
ALTER TABLE adjutant_retrospectives DROP COLUMN beads_failed;
ALTER TABLE adjutant_retrospectives DROP COLUMN avg_bead_time_mins;

-- Proposal → epic linkage. Nothing ever wrote to it once proposal completion became
-- coordinator-driven, and there are no epics to link to any more.
DROP INDEX IF EXISTS idx_proposal_epics_proposal;
DROP INDEX IF EXISTS idx_proposal_epics_epic;
DROP TABLE IF EXISTS proposal_epics;
