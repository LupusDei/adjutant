import { useState, type DragEvent, type ReactNode } from 'react';

import type { Task, TaskStatus } from '../../types/tasks';
import { draggedTaskId, isTaskDrag } from './task-drag';
import { STATUS_LABELS } from './task-format';
import { TaskRow } from './TaskRow';

export interface TaskLaneProps {
  status: TaskStatus;
  tasks: Task[];
  /** Shown instead of rows when the lane is empty. */
  emptyText: string;
  openTaskId: string | null;
  /** Project names by id, when rows from several projects are mixed. */
  projectNames: Map<string, string> | null;
  onOpen: (id: string) => void;
  onStatusChange: (id: string, status: TaskStatus) => void;
  /** Goes under the rows, e.g. a button that loads more. */
  children?: ReactNode;
}

/** All tasks with one status. Dropping a row here gives it that status. */
export function TaskLane({
  status, tasks, emptyText, openTaskId, projectNames, onOpen, onStatusChange, children,
}: TaskLaneProps) {
  const [isTarget, setIsTarget] = useState(false);
  const label = STATUS_LABELS[status];

  const handleDragOver = (event: DragEvent) => {
    if (!isTaskDrag(event)) return;
    event.preventDefault(); // marks the lane as a valid drop target
    setIsTarget(true);
  };

  const handleDrop = (event: DragEvent) => {
    setIsTarget(false);
    const id = draggedTaskId(event);
    if (!id) return;
    event.preventDefault();
    if (!tasks.some((task) => task.id === id)) onStatusChange(id, status);
  };

  return (
    <section
      className="task-lane"
      aria-label={label}
      data-target={isTarget || undefined}
      onDragEnter={handleDragOver}
      onDragOver={handleDragOver}
      onDragLeave={(event) => {
        // Moving between rows inside the lane also fires dragleave.
        const isStillInside = event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget);
        if (!isStillInside) setIsTarget(false);
      }}
      onDrop={handleDrop}
    >
      <h3 className="task-lane-header">
        {label} <span className="task-lane-count">{tasks.length}</span>
      </h3>
      <div className="task-lane-body">
        {tasks.length === 0 ? (
          <p className="task-note">{emptyText}</p>
        ) : (
          <ul className="task-list">
            {tasks.map((task) => (
              <TaskRow
                key={task.id}
                task={task}
                isOpen={task.id === openTaskId}
                projectName={projectNames?.get(task.projectId)}
                canDrag
                onOpen={onOpen}
                onStatusChange={onStatusChange}
              />
            ))}
          </ul>
        )}
        {children}
      </div>
    </section>
  );
}
