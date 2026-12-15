import { describe, it, expect } from 'vitest';
import { timelineEventProject, timelineActionText } from '../../src/components/dashboard/timelineRow';

/** Timeline row helpers (Overview dashboard timeline section). */
describe('timelineEventProject', () => {
  const projects = [
    { id: '7fab7406', name: 'bloomfolio' },
    { id: '0e578d15', name: 'adjutant' },
  ];

  it('looks up the name of the project the event carries', () => {
    expect(timelineEventProject({ detail: { projectId: '0e578d15' } }, projects)).toBe('adjutant');
  });

  it('returns detail.projectName when the event names the project itself', () => {
    expect(timelineEventProject({ detail: { projectName: 'bloomfolio' } }, projects)).toBe('bloomfolio');
  });

  it('returns null when the event has no project', () => {
    expect(timelineEventProject({ detail: null }, projects)).toBeNull();
    expect(timelineEventProject({ detail: { status: 'idle' } }, projects)).toBeNull();
  });

  it('returns null when the project is unknown or not a string', () => {
    expect(timelineEventProject({ detail: { projectId: 'deadbeef' } }, projects)).toBeNull();
    expect(timelineEventProject({ detail: { projectName: 42 } }, projects)).toBeNull();
  });
});

describe('timelineActionText', () => {
  it('collapses newlines to single spaces (no char truncation — CSS handles overflow)', () => {
    expect(timelineActionText('line one\nline two')).toBe('line one line two');
  });

  it('trims surrounding whitespace', () => {
    expect(timelineActionText('  hello  ')).toBe('hello');
  });

  it('does NOT truncate long text (the wide column + CSS ellipsis show as much as fits)', () => {
    const long = 'x'.repeat(300);
    expect(timelineActionText(long)).toBe(long);
  });
});
