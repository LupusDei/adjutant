/** Tests for useDebouncedValue: a value that waits for changes to settle. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';

import { useDebouncedValue } from '../../src/hooks/useDebouncedValue';

function render(initial: string) {
  return renderHook(({ value }) => useDebouncedValue(value, 200), { initialProps: { value: initial } });
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('useDebouncedValue', () => {
  it('should start with the value it was given', () => {
    const { result } = render('a');

    expect(result.current).toBe('a');
  });

  it('should follow a change only after the delay', () => {
    const { result, rerender } = render('a');

    rerender({ value: 'ab' });
    act(() => { vi.advanceTimersByTime(199); });
    expect(result.current).toBe('a');

    act(() => { vi.advanceTimersByTime(1); });
    expect(result.current).toBe('ab');
  });

  it('should skip the values in between when changes keep coming', () => {
    const { result, rerender } = render('a');

    rerender({ value: 'ab' });
    act(() => { vi.advanceTimersByTime(150); });
    rerender({ value: 'abc' });
    act(() => { vi.advanceTimersByTime(150); });
    expect(result.current).toBe('a');

    act(() => { vi.advanceTimersByTime(50); });
    expect(result.current).toBe('abc');
  });
});
