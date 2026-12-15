/** Tests for the wording helpers used across the Tasks screen. */
import { describe, it, expect } from 'vitest';

import { formatAge, personLabel } from '../../src/components/tasks/task-format';

describe('personLabel', () => {
  it('should call the operator "you" and leave agent names alone', () => {
    expect(personLabel('user')).toBe('you');
    expect(personLabel('raynor')).toBe('raynor');
  });
});

describe('formatAge', () => {
  const now = new Date('2026-12-15T12:00:00.000Z').getTime();

  it.each([
    ['2026-12-15T11:59:40.000Z', 'just now'],
    ['2026-12-15T11:55:00.000Z', '5 min ago'],
    ['2026-12-15T09:00:00.000Z', '3 h ago'],
    ['2026-12-14T09:00:00.000Z', 'yesterday'],
    ['2026-12-11T12:00:00.000Z', '4 days ago'],
    ['2026-11-02T12:00:00.000Z', 'Nov 2'],
    ['2025-11-02T12:00:00.000Z', 'Nov 2, 2025'],
  ])('should describe %s as "%s"', (iso, expected) => {
    expect(formatAge(iso, now)).toBe(expected);
  });

  it('should say "just now" when the clock here is slightly behind the server', () => {
    expect(formatAge('2026-12-15T12:00:05.000Z', now)).toBe('just now');
  });
});
