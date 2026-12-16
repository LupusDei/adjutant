import { useCallback, useEffect, useState } from 'react';

import { useCommunicationActions } from '../contexts/CommunicationContext';
import { api } from '../services/api';
import type { ClaudeSession } from '../types';

/** How often the list is loaded again while it is shown, for sessions whose process went away. */
const RELOAD_MS = 30_000;

export interface UseClaudeSessionsResult {
  /** Latest activity first. */
  sessions: ClaudeSession[];
  loading: boolean;
  error: string | null;
}

function byLatestActivity(a: ClaudeSession, b: ClaudeSession): number {
  return b.lastActivityAt.localeCompare(a.lastActivityAt);
}

/**
 * The Claude Code sessions that report to Adjutant. Each change their hooks report arrives over
 * the WebSocket and is taken as it is; the list is loaded again now and then all the same, because
 * a session whose process ended without a word is only noticed when it is asked for.
 */
export function useClaudeSessions(enabled = true): UseClaudeSessionsResult {
  const [sessions, setSessions] = useState<ClaudeSession[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const { subscribeSessions } = useCommunicationActions();

  const load = useCallback(async () => {
    try {
      setSessions([...(await api.sessions.list())].sort(byLatestActivity));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    if (!enabled) return;
    void load();
    const timer = setInterval(() => {
      if (!document.hidden) void load();
    }, RELOAD_MS);
    return () => { clearInterval(timer); };
  }, [enabled, load]);

  useEffect(() => {
    if (!enabled) return;
    return subscribeSessions((changed) => {
      setSessions((current) =>
        [changed, ...current.filter((session) => session.id !== changed.id)].sort(byLatestActivity),
      );
    });
  }, [enabled, subscribeSessions]);

  return { sessions, loading, error };
}
