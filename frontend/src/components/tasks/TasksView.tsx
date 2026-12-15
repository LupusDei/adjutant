/**
 * TasksView — what is being worked on, what is waiting, and what got done.
 *
 * One layout for every width: the three lanes sit side by side on a wide screen and
 * stack on a narrow one. The project comes from the selector in the app header.
 */
import { useCallback, useMemo, useRef, useState } from 'react';

import { useProject } from '../../contexts/ProjectContext';
import { useAssignees } from '../../hooks/useAssignees';
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import { useTasks } from '../../hooks/useTasks';
import type { Task, TaskStatus } from '../../types/tasks';
import { AssigneeSelect } from './AssigneeSelect';
import { STATUS_ORDER } from './task-format';
import { TaskComposer } from './TaskComposer';
import { TaskLane } from './TaskLane';
import { TaskPanel } from './TaskPanel';
import './tasks.css';

const SEARCH_DELAY_MS = 200;

const EMPTY_LANE: Record<TaskStatus, string> = {
  in_progress: 'Nothing in progress.',
  todo: 'Nothing waiting.',
  done: 'Nothing finished yet.',
};

export interface TasksViewProps {
  /** Whether this tab is showing. A hidden tab stops fetching. */
  isActive?: boolean;
}

export function TasksView({ isActive = true }: TasksViewProps) {
  const { projects, selectedProject } = useProject();
  const [assignee, setAssignee] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [openTaskId, setOpenTaskId] = useState<string | null>(null);
  // The row it was opened from. Differs once you go on to a subtask or the parent.
  const [openRowId, setOpenRowId] = useState<string | null>(null);
  const lanesRef = useRef<HTMLDivElement>(null);
  const [changeError, setChangeError] = useState<string | null>(null);

  const agents = useAssignees(isActive);
  const {
    inProgress, todo, done, hasMoreDone, showMoreDone, loading, error,
    createTask, updateTask, deleteTask,
  } = useTasks({
    projectId: selectedProject?.id ?? null,
    assignee,
    search: useDebouncedValue(search, SEARCH_DELAY_MS),
    enabled: isActive,
  });

  const projectNames = useMemo(
    () => (selectedProject ? null : new Map(projects.map(({ id, name }) => [id, name]))),
    [projects, selectedProject],
  );

  const changeStatus = useCallback((id: string, status: TaskStatus) => {
    setChangeError(null);
    updateTask(id, { status }).catch((err: unknown) => {
      setChangeError(`${id} was not changed. ${err instanceof Error ? err.message : String(err)}`);
    });
  }, [updateTask]);

  const openFromRow = useCallback((id: string) => {
    setOpenRowId(id);
    setOpenTaskId(id);
  }, []);

  const closePanel = useCallback(() => {
    // Give focus back to the row, wherever it is now: its task may have changed lanes.
    lanesRef.current?.querySelector<HTMLElement>('[data-open] .task-open')?.focus();
    setOpenRowId(null);
    setOpenTaskId(null);
  }, []);

  const lanes: Record<TaskStatus, Task[]> = { in_progress: inProgress, todo, done };
  const isFiltered = assignee !== null || search.trim() !== '';
  const isEmpty = inProgress.length + todo.length + done.length === 0;
  const problem = changeError ?? (error !== null ? `Tasks could not be loaded. ${error}` : null);

  const renderLanes = () => {
    if (loading) return <p className="task-note">Loading tasks…</p>;
    if (isEmpty && error !== null) return null;
    if (isEmpty && isFiltered) return <p className="task-note">No tasks match.</p>;
    if (isEmpty) {
      const where = selectedProject ? ` in ${selectedProject.name}` : '';
      return <p className="task-note">No tasks{where} yet. Type one above and press Enter.</p>;
    }
    return (
      <div className="task-lanes" ref={lanesRef}>
        {STATUS_ORDER.map((status) => (
          <TaskLane
            key={status}
            status={status}
            tasks={lanes[status]}
            emptyText={isFiltered ? 'No matches.' : EMPTY_LANE[status]}
            openTaskId={openRowId}
            projectNames={projectNames}
            onOpen={openFromRow}
            onStatusChange={changeStatus}
          >
            {status === 'done' && hasMoreDone && (
              <button type="button" className="task-button" onClick={showMoreDone}>Show older</button>
            )}
          </TaskLane>
        ))}
      </div>
    );
  };

  return (
    <div className="tasks">
      <div className="tasks-main">
        <h2 className="sr-only">Tasks</h2>
        <TaskComposer project={selectedProject} projects={projects} agents={agents} onCreate={createTask} />
        <div className="task-filters">
          <input
            type="search"
            className="task-control"
            aria-label="Search tasks"
            placeholder="Search tasks"
            value={search}
            onChange={(event) => { setSearch(event.target.value); }}
          />
          <AssigneeSelect
            label="Show tasks for"
            emptyLabel="Anyone"
            value={assignee}
            agents={agents}
            onChange={setAssignee}
          />
        </div>
        {problem !== null && <p className="task-error" role="alert">{problem}</p>}
        {renderLanes()}
      </div>
      {openTaskId !== null && (
        <TaskPanel
          key={openTaskId}
          taskId={openTaskId}
          agents={agents}
          onOpen={setOpenTaskId}
          onClose={closePanel}
          onCreate={createTask}
          onUpdate={updateTask}
          onDelete={deleteTask}
        />
      )}
    </div>
  );
}
