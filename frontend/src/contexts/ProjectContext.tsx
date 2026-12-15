import { createContext, useContext, useState, useCallback, useMemo, useEffect, type ReactNode } from 'react';
import api from '../services/api';
import type { ProjectInfo } from '../types';

// ============================================================================
// Types
// ============================================================================

export interface ProjectContextValue {
  /** All registered projects */
  projects: ProjectInfo[];
  /** Currently selected project (null = all projects / town-level) */
  selectedProject: ProjectInfo | null;
  /** Whether projects are currently loading */
  loading: boolean;
  /** Set the selected project */
  selectProject: (projectId: string | null) => void;
  /** Refresh the project list */
  refresh: () => void;
}

// ============================================================================
// Context
// ============================================================================

const ProjectContext = createContext<ProjectContextValue | null>(null);

const STORAGE_KEY = 'adjutant-selected-project';

/**
 * Stored when "all projects" is chosen on purpose. Nothing stored means no choice has
 * been made yet, which is when the first project gets picked.
 */
const ALL_PROJECTS = 'all';

// ============================================================================
// Provider
// ============================================================================

export function ProjectProvider({ children }: { children: ReactNode }) {
  const [projects, setProjects] = useState<ProjectInfo[]>([]);
  // A project id, ALL_PROJECTS, or null while nothing has been chosen.
  const [selection, setSelection] = useState<string | null>(() => {
    try {
      return localStorage.getItem(STORAGE_KEY);
    } catch {
      return null;
    }
  });
  const [loading, setLoading] = useState(true);

  // Fetch projects on mount
  const fetchProjects = useCallback(async () => {
    try {
      setLoading(true);
      const result = await api.projects.list();
      setProjects(result);
    } catch {
      // Silent fail — projects list is non-critical
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchProjects();
  }, [fetchProjects]);

  // Derive selected project from ID
  const selectedProject = useMemo(
    () => projects.find((p) => p.id === selection) ?? null,
    [selection, projects],
  );

  const selectProject = useCallback((projectId: string | null) => {
    const next = projectId ?? ALL_PROJECTS;
    setSelection(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch { /* ignore */ }
  }, []);

  // Pick the first project until a choice has been made
  useEffect(() => {
    const firstProject = projects[0];
    if (selection === null && firstProject) selectProject(firstProject.id);
  }, [selection, projects, selectProject]);

  const refresh = useCallback(() => {
    void fetchProjects();
  }, [fetchProjects]);

  const value = useMemo(() => ({
    projects,
    selectedProject,
    loading,
    selectProject,
    refresh,
  }), [projects, selectedProject, loading, selectProject, refresh]);

  return (
    <ProjectContext.Provider value={value}>
      {children}
    </ProjectContext.Provider>
  );
}

// ============================================================================
// Hooks
// ============================================================================

/**
 * Hook to access project context.
 */
export function useProject(): ProjectContextValue {
  const context = useContext(ProjectContext);
  if (!context) {
    throw new Error('useProject must be used within a ProjectProvider');
  }
  return context;
}

export default ProjectContext;
