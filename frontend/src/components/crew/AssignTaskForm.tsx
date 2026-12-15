import { useState, type CSSProperties, type SyntheticEvent } from 'react';

import { useProject } from '../../contexts/ProjectContext';
import { useTasks } from '../../hooks/useTasks';

export interface AssignTaskFormProps {
  agentName: string;
  /** The agent's project. The roster only carries its name. */
  projectName: string | null;
  onClose: () => void;
}

/** Hands one of the waiting tasks to an agent, who is told about it by the server. */
export function AssignTaskForm({ agentName, projectName, onClose }: AssignTaskFormProps) {
  const { projects } = useProject();
  const projectId = projects.find((project) => project.name === projectName)?.id ?? null;
  const { todo, loading, error: loadError, updateTask } = useTasks({ projectId });
  const [taskId, setTaskId] = useState('');
  const [saving, setSaving] = useState(false);
  const [assignError, setAssignError] = useState<string | null>(null);

  const waiting = todo.filter((task) => task.assignee === null);
  const error = assignError ?? loadError;

  const assign = async (event: SyntheticEvent) => {
    event.preventDefault();
    setSaving(true);
    setAssignError(null);
    try {
      await updateTask(taskId, { assignee: agentName });
      onClose();
    } catch (err) {
      setAssignError(err instanceof Error ? err.message : String(err));
      setSaving(false);
    }
  };

  const prompt = loading ? 'Loading tasks…' : waiting.length === 0 ? 'No tasks waiting' : 'Choose a task';

  return (
    <>
      <form style={styles.form} onSubmit={(event) => { void assign(event); }}>
        <select
          style={styles.select}
          aria-label={`Task for ${agentName}`}
          autoFocus
          value={taskId}
          onChange={(event) => { setTaskId(event.target.value); }}
        >
          <option value="">{prompt}</option>
          {waiting.map((task) => (
            <option key={task.id} value={task.id}>{task.id} {task.title}</option>
          ))}
        </select>
        <button style={styles.button} type="submit" disabled={!taskId || saving}>ASSIGN</button>
        <button style={styles.button} type="button" aria-label="Cancel" onClick={onClose}>✕</button>
      </form>
      {error !== null && <div style={styles.error} role="alert">{error}</div>}
    </>
  );
}

const styles = {
  form: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    marginTop: '4px',
  },
  select: {
    flex: 1,
    minWidth: 0,
    padding: '3px 6px',
    border: '1px solid var(--crt-phosphor-dim)',
    backgroundColor: 'var(--theme-bg-elevated)',
    color: 'var(--crt-phosphor)',
    fontSize: '0.75rem',
    fontFamily: 'inherit',
  },
  button: {
    padding: '3px 8px',
    border: '1px solid var(--crt-phosphor)',
    backgroundColor: 'transparent',
    color: 'var(--crt-phosphor)',
    fontSize: '0.65rem',
    fontWeight: 'bold',
    fontFamily: 'inherit',
    cursor: 'pointer',
  },
  error: {
    fontSize: '0.7rem',
    color: '#FF4444',
  },
} satisfies Record<string, CSSProperties>;
