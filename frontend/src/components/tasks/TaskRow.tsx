import type { Task, TaskStatus } from '../../types/tasks';
import { startTaskDrag } from './task-drag';
import { formatAge, personLabel, PRIORITY_LABELS, STATUS_MARKS } from './task-format';

export interface TaskRowProps {
  task: Task;
  /** Whether this task's details are showing. */
  isOpen?: boolean;
  /** Set when rows from several projects are mixed. */
  projectName?: string | undefined;
  /** Whether the row can be dragged to another lane. */
  canDrag?: boolean;
  onOpen: (id: string) => void;
  onStatusChange: (id: string, status: TaskStatus) => void;
}

/** One task: its mark completes or reopens it, the rest opens its details. */
export function TaskRow({ task, isOpen = false, projectName, canDrag = false, onOpen, onStatusChange }: TaskRowProps) {
  const isDone = task.status === 'done';
  const markAction = isDone ? `Reopen ${task.id}` : `Mark ${task.id} done`;

  return (
    <li
      className="task-row"
      data-status={task.status}
      data-open={isOpen || undefined}
      draggable={canDrag}
      onDragStart={(event) => { startTaskDrag(event, task.id); }}
    >
      <button
        type="button"
        className="task-mark"
        aria-label={markAction}
        title={markAction}
        onClick={() => { onStatusChange(task.id, isDone ? 'todo' : 'done'); }}
      >
        {STATUS_MARKS[task.status]}
      </button>
      <button type="button" className="task-open" onClick={() => { onOpen(task.id); }}>
        <span className="task-title">{task.title}</span>
        <span className="task-meta">
          <span>{task.id}</span>
          {task.priority !== 'normal' && (
            <span data-priority={task.priority}>{PRIORITY_LABELS[task.priority]}</span>
          )}
          {task.assignee !== null && <span>{personLabel(task.assignee)}</span>}
          {task.parentId !== null && <span>part of {task.parentId}</span>}
          {task.subtaskCount > 0 && (
            <span>{task.subtaskDoneCount} of {task.subtaskCount} done</span>
          )}
          {projectName !== undefined && <span>{projectName}</span>}
          {task.completedAt !== null && <span>{formatAge(task.completedAt)}</span>}
        </span>
      </button>
    </li>
  );
}
