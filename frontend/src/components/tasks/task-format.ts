/** Wording shared by the Tasks screen. */
import type { TaskPriority, TaskStatus } from '../../types/tasks';

/** The operator's id wherever a task records a person. */
export const OPERATOR = 'user';

export const STATUS_LABELS: Record<TaskStatus, string> = {
  in_progress: 'In progress',
  todo: 'To do',
  done: 'Done',
};

/** Statuses in the order the screen shows them: what is moving comes first. */
export const STATUS_ORDER: TaskStatus[] = ['in_progress', 'todo', 'done'];

/** Terminal-style checkbox for each status. */
export const STATUS_MARKS: Record<TaskStatus, string> = {
  in_progress: '[>]',
  todo: '[ ]',
  done: '[x]',
};

export const PRIORITY_LABELS: Record<TaskPriority, string> = {
  high: 'High',
  normal: 'Normal',
  low: 'Low',
};

/** How to name a person in running text. */
export function personLabel(id: string): string {
  return id === OPERATOR ? 'you' : id;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** How long ago something happened, in words. Falls back to a date after a week. */
export function formatAge(iso: string, now = Date.now()): string {
  const then = new Date(iso);
  const elapsed = now - then.getTime();
  if (elapsed < MINUTE) return 'just now';
  if (elapsed < HOUR) return `${String(Math.floor(elapsed / MINUTE))} min ago`;
  if (elapsed < DAY) return `${String(Math.floor(elapsed / HOUR))} h ago`;
  if (elapsed < 2 * DAY) return 'yesterday';
  if (elapsed < 7 * DAY) return `${String(Math.floor(elapsed / DAY))} days ago`;

  const sameYear = then.getFullYear() === new Date(now).getFullYear();
  return then.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
  });
}
