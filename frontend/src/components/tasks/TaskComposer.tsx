import { useState } from 'react';

import type { ProjectInfo } from '../../types';
import type { CreateTaskInput, TaskPriority } from '../../types/tasks';
import { AssigneeSelect } from './AssigneeSelect';
import { PRIORITY_LABELS } from './task-format';
import { TaskPrompt } from './TaskPrompt';

export interface TaskComposerProps {
  /** Project new tasks go to, or null to ask. */
  project: ProjectInfo | null;
  projects: ProjectInfo[];
  agents: string[];
  onCreate: (input: CreateTaskInput) => Promise<unknown>;
}

/** The line at the top of the screen that adds a task. */
export function TaskComposer({ project, projects, agents, onCreate }: TaskComposerProps) {
  const [chosenProjectId, setChosenProjectId] = useState('');
  const [priority, setPriority] = useState<TaskPriority>('normal');
  const [assignee, setAssignee] = useState<string | null>(null);

  const create = async (title: string) => {
    const projectId = project?.id ?? chosenProjectId;
    if (!projectId) throw new Error('Choose a project for this task.');
    await onCreate({ projectId, title, priority, assignee });
    setPriority('normal');
    setAssignee(null);
  };

  return (
    <TaskPrompt label={project ? `Add a task to ${project.name}` : 'Add a task'} onSubmit={create}>
      {!project && (
        <select
          className="task-control"
          aria-label="Project"
          value={chosenProjectId}
          onChange={(event) => { setChosenProjectId(event.target.value); }}
        >
          <option value="">Project</option>
          {projects.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select>
      )}
      <PrioritySelect value={priority} onChange={setPriority} />
      <AssigneeSelect
        label="Assign to"
        emptyLabel="Unassigned"
        value={assignee}
        agents={agents}
        onChange={setAssignee}
      />
    </TaskPrompt>
  );
}

export interface PrioritySelectProps {
  value: TaskPriority;
  onChange: (priority: TaskPriority) => void;
}

export function PrioritySelect({ value, onChange }: PrioritySelectProps) {
  return (
    <select
      className="task-control"
      aria-label="Priority"
      value={value}
      // The options below are exactly the TaskPriority values.
      onChange={(event) => { onChange(event.target.value as TaskPriority); }}
    >
      {Object.entries(PRIORITY_LABELS).map(([priority, label]) => (
        <option key={priority} value={priority}>{label}</option>
      ))}
    </select>
  );
}
