import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { type ReactNode } from 'react';

// Mock the api module
const mockProjectsList = vi.fn();
vi.mock('../../../src/services/api', () => ({
  default: {
    projects: {
      list: (...args: unknown[]) => mockProjectsList(...args),
    },
  },
}));

import { ProjectProvider, useProject } from '../../../src/contexts/ProjectContext';

function wrapper({ children }: { children: ReactNode }) {
  return <ProjectProvider>{children}</ProjectProvider>;
}

const MOCK_PROJECTS = [
  { id: 'proj-1', name: 'adjutant', path: '/code/adjutant', sessions: [], createdAt: '2026-01-01T00:00:00Z' },
  { id: 'proj-2', name: 'gastown', path: '/code/gastown', sessions: [], createdAt: '2026-01-01T00:00:00Z' },
  { id: 'proj-3', name: 'ios-app', path: '/code/ios', sessions: [], createdAt: '2026-01-01T00:00:00Z' },
];

describe('ProjectContext', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.removeItem('adjutant-selected-project');
    mockProjectsList.mockResolvedValue(MOCK_PROJECTS);
  });

  describe('selectProject (client-side only)', () => {
    it('should update localStorage when selecting a project', async () => {
      const { result } = renderHook(() => useProject(), { wrapper });

      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      await act(async () => {
        result.current.selectProject('proj-2');
      });

      expect(localStorage.getItem('adjutant-selected-project')).toBe('proj-2');
    });

    it('should update selectedProject state when selecting', async () => {
      const { result } = renderHook(() => useProject(), { wrapper });

      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      await act(async () => {
        result.current.selectProject('proj-2');
      });

      expect(result.current.selectedProject?.id).toBe('proj-2');
      expect(result.current.selectedProject?.name).toBe('gastown');
    });

    it('should stay on all projects when that is chosen', async () => {
      const { result } = renderHook(() => useProject(), { wrapper });
      await waitFor(() => { expect(result.current.selectedProject?.id).toBe('proj-1'); });

      act(() => { result.current.selectProject(null); });

      expect(result.current.selectedProject).toBeNull();
    });

    it('should still be on all projects after a reload', async () => {
      const first = renderHook(() => useProject(), { wrapper });
      await waitFor(() => { expect(first.result.current.loading).toBe(false); });
      act(() => { first.result.current.selectProject(null); });
      first.unmount();

      const { result } = renderHook(() => useProject(), { wrapper });
      await waitFor(() => { expect(result.current.loading).toBe(false); });

      expect(result.current.selectedProject).toBeNull();
    });
  });

  describe('auto-select on fresh load', () => {
    it('should auto-select the first project on fresh load', async () => {
      const { result } = renderHook(() => useProject(), { wrapper });

      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      expect(result.current.selectedProject?.id).toBe('proj-1');
      expect(localStorage.getItem('adjutant-selected-project')).toBe('proj-1');
    });

    it('should not auto-select when localStorage already has a selection', async () => {
      localStorage.setItem('adjutant-selected-project', 'proj-3');

      const { result } = renderHook(() => useProject(), { wrapper });

      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      // Should respect localStorage, not auto-select
      expect(result.current.selectedProject?.id).toBe('proj-3');
    });
  });
});
