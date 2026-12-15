/**
 * TaskPanel — one task in full, beside the lanes.
 *
 * It does not cover the lanes on a wide screen, so you can click through one task after
 * another without closing it. Mount it with `key={taskId}`: that resets any half-made
 * edit when another task opens.
 */
import { useEffect, useRef, useState, type KeyboardEvent, type SyntheticEvent } from 'react';

import { useTask } from '../../hooks/useTask';
import { useTaskCost } from '../../hooks/useTaskCost';
import type { CreateTaskInput, TaskDetail, UpdateTaskInput } from '../../types/tasks';
import { MarkdownBody } from '../chat/MarkdownBody';
import { AssigneeSelect } from './AssigneeSelect';
import { formatAge, personLabel, STATUS_LABELS, STATUS_ORDER } from './task-format';
import { PrioritySelect } from './TaskComposer';
import { TaskPrompt } from './TaskPrompt';
import { TaskRow } from './TaskRow';

export interface TaskPanelProps {
  taskId: string;
  agents: string[];
  /** Show another task's details: the parent or a subtask. */
  onOpen: (id: string) => void;
  onClose: () => void;
  onCreate: (input: CreateTaskInput) => Promise<unknown>;
  onUpdate: (id: string, patch: UpdateTaskInput) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}

export function TaskPanel({ taskId, agents, onOpen, onClose, onCreate, onUpdate, onDelete }: TaskPanelProps) {
  const { task, error: loadError, refresh } = useTask(taskId);
  // Values the user just picked, shown until the server's answer replaces them.
  const [picked, setPicked] = useState<UpdateTaskInput>({});
  const [changeError, setChangeError] = useState<string | null>(null);
  const [isEditing, setIsEditing] = useState(false);
  const panelRef = useRef<HTMLElement>(null);

  // Move focus in so the keyboard follows.
  useEffect(() => { panelRef.current?.focus(); }, []);

  const change = async (id: string, patch: UpdateTaskInput) => {
    setChangeError(null);
    if (id === taskId) setPicked((prev) => ({ ...prev, ...patch }));
    try {
      await onUpdate(id, patch);
    } catch (err) {
      setChangeError(`${id} was not changed. ${err instanceof Error ? err.message : String(err)}`);
    }
    await refresh();
    setPicked({});
  };

  const closeOnEscape = (event: KeyboardEvent) => {
    if (event.key === 'Escape') onClose();
  };

  const shown: TaskDetail | null = task && { ...task, ...picked };
  const problem = changeError ?? loadError;

  return (
    <aside
      ref={panelRef}
      className="task-panel"
      aria-label={`Task ${taskId}`}
      tabIndex={-1}
      onKeyDown={closeOnEscape}
    >
      <div className="task-panel-bar">
        <span className="task-panel-id">{taskId}</span>
        {shown && !isEditing && (
          <button type="button" className="task-button" onClick={() => { setIsEditing(true); }}>Edit</button>
        )}
        <button type="button" className="task-button" onClick={onClose}>Close</button>
      </div>

      {problem !== null && <p className="task-error" role="alert">{problem}</p>}
      {shown === null && problem === null && <p className="task-note">Loading {taskId}…</p>}

      {shown && (
        <>
          {shown.parent && (
            <button
              type="button"
              className="task-parent"
              onClick={() => { if (shown.parent) onOpen(shown.parent.id); }}
            >
              Part of {shown.parent.id} {shown.parent.title}
            </button>
          )}

          {isEditing ? (
            <TaskEditor
              task={shown}
              onCancel={() => { setIsEditing(false); }}
              onSave={async (patch) => {
                await onUpdate(taskId, patch);
                await refresh();
                setIsEditing(false);
              }}
            />
          ) : (
            <div className="task-panel-text">
              <h3 className="task-panel-title">{shown.title}</h3>
              {shown.description !== '' && <MarkdownBody>{shown.description}</MarkdownBody>}
            </div>
          )}

          <div className="task-panel-fields">
            <div className="task-status" role="group" aria-label="Status">
              {STATUS_ORDER.map((status) => (
                <button
                  key={status}
                  type="button"
                  aria-pressed={shown.status === status}
                  onClick={() => { if (shown.status !== status) void change(taskId, { status }); }}
                >
                  {STATUS_LABELS[status]}
                </button>
              ))}
            </div>
            <label>
              <span aria-hidden="true">Assigned to</span>
              <AssigneeSelect
                label="Assigned to"
                emptyLabel="Nobody"
                value={shown.assignee}
                agents={agents}
                onChange={(assignee) => { void change(taskId, { assignee }); }}
              />
            </label>
            <label>
              <span aria-hidden="true">Priority</span>
              <PrioritySelect value={shown.priority} onChange={(priority) => { void change(taskId, { priority }); }} />
            </label>
          </div>

          {shown.parentId === null && (
            <section className="task-subtasks" aria-label="Subtasks">
              <h4 className="task-panel-heading">
                Subtasks
                {shown.subtaskCount > 0 && (
                  <span className="task-lane-count">
                    {`${String(shown.subtaskDoneCount)} of ${String(shown.subtaskCount)} done`}
                  </span>
                )}
              </h4>
              {shown.subtasks.length > 0 && (
                <ul className="task-list">
                  {shown.subtasks.map((subtask) => (
                    <TaskRow
                      key={subtask.id}
                      // The panel already says whose subtasks these are.
                      task={{ ...subtask, parentId: null }}
                      onOpen={onOpen}
                      onStatusChange={(id, status) => { void change(id, { status }); }}
                    />
                  ))}
                </ul>
              )}
              <TaskPrompt
                label="Add a subtask"
                onSubmit={async (title) => {
                  await onCreate({ projectId: shown.projectId, parentId: taskId, title });
                  await refresh();
                }}
              />
            </section>
          )}

          <TaskFooter task={shown} onDelete={async () => { await onDelete(taskId); onClose(); }} />
        </>
      )}
    </aside>
  );
}

interface TaskEditorProps {
  task: TaskDetail;
  onSave: (patch: { title: string; description: string }) => Promise<void>;
  onCancel: () => void;
}

/** Edits the title and description together. A failed save keeps what was typed. */
function TaskEditor({ task, onSave, onCancel }: TaskEditorProps) {
  const [title, setTitle] = useState(task.title);
  const [description, setDescription] = useState(task.description);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async (event: SyntheticEvent) => {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await onSave({ title: title.trim(), description });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setSaving(false);
    }
  };

  return (
    <form
      className="task-editor"
      onSubmit={(event) => { void save(event); }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.stopPropagation(); // Escape leaves the editor first, then the panel
        onCancel();
      }}
    >
      <label>
        Title
        <input className="task-control" autoFocus value={title} onChange={(event) => { setTitle(event.target.value); }} />
      </label>
      <label>
        Description
        <textarea
          className="task-control"
          rows={8}
          value={description}
          onChange={(event) => { setDescription(event.target.value); }}
        />
      </label>
      {error !== null && <p className="task-error" role="alert">{error}</p>}
      <div className="task-actions">
        <button type="submit" className="task-button" disabled={saving || !title.trim()}>Save changes</button>
        <button type="button" className="task-button" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

/** Where the task came from, what it cost, and the way to delete it. */
function TaskFooter({ task, onDelete }: { task: TaskDetail; onDelete: () => Promise<void> }) {
  const cost = useTaskCost(task.id);
  const [isConfirming, setIsConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const confirmDelete = async () => {
    setError(null);
    try {
      await onDelete();
    } catch (err) {
      setError(`${task.id} was not deleted. ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const withSubtasks =
    task.subtaskCount === 0 ? ''
    : task.subtaskCount === 1 ? ' and its subtask'
    : ` and its ${String(task.subtaskCount)} subtasks`;

  return (
    <footer className="task-panel-footer">
      <p>
        Added by {personLabel(task.createdBy)} {formatAge(task.createdAt)}.
        {task.completedAt !== null && ` Finished ${formatAge(task.completedAt)}.`}
        {cost !== null && cost.totalCost > 0 && ` Cost so far $${cost.totalCost.toFixed(2)}.`}
      </p>
      {error !== null && <p className="task-error" role="alert">{error}</p>}
      {isConfirming ? (
        <div className="task-actions">
          <p>Delete {task.id}{withSubtasks}? This can’t be undone.</p>
          <button type="button" className="task-button" data-danger onClick={() => { void confirmDelete(); }}>
            Delete for good
          </button>
          <button type="button" className="task-button" onClick={() => { setIsConfirming(false); }}>Keep it</button>
        </div>
      ) : (
        <button type="button" className="task-button" data-danger onClick={() => { setIsConfirming(true); }}>
          Delete
        </button>
      )}
    </footer>
  );
}
