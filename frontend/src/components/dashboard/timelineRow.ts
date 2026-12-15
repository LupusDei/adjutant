/**
 * Pure helpers for the Overview dashboard timeline rows (adj timeline UX pass).
 */

/**
 * The name of the project an event belongs to, when the event says so. The backend
 * `events` table has no project column, so many events (e.g. status_change) have none.
 */
export function timelineEventProject(
  evt: { detail: Record<string, unknown> | null },
  projects: readonly { id: string; name: string }[],
): string | null {
  const projectName = evt.detail?.['projectName'];
  if (typeof projectName === 'string' && projectName) return projectName;
  return projects.find((project) => project.id === evt.detail?.['projectId'])?.name ?? null;
}

/**
 * Normalize an event action for single-line display: collapse newlines to
 * spaces and trim. Deliberately does NOT char-truncate — the row's action
 * column is flex:1 and uses CSS ellipsis, so it expands to fill the (wide)
 * available space and only ellipsizes on real overflow.
 */
export function timelineActionText(action: string): string {
  return action.replace(/\n/g, ' ').trim();
}
