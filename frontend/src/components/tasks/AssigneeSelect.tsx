import { OPERATOR } from './task-format';

export interface AssigneeSelectProps {
  /** Accessible name. */
  label: string;
  value: string | null;
  /** What the empty choice means here, e.g. "Unassigned" or "Anyone". */
  emptyLabel: string;
  agents: string[];
  onChange: (assignee: string | null) => void;
}

/** Picks an agent, the operator, or nobody. */
export function AssigneeSelect({ label, value, emptyLabel, agents, onChange }: AssigneeSelectProps) {
  // An assignee who is offline right now still has to appear as the current choice.
  const names = value && value !== OPERATOR && !agents.includes(value) ? [value, ...agents] : agents;

  return (
    <select
      className="task-control"
      aria-label={label}
      value={value ?? ''}
      onChange={(event) => { onChange(event.target.value || null); }}
    >
      <option value="">{emptyLabel}</option>
      <option value={OPERATOR}>You</option>
      {names.map((name) => <option key={name} value={name}>{name}</option>)}
    </select>
  );
}
