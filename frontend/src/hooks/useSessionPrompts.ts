import { useCallback, useEffect, useState } from 'react';

import { useCommunicationActions } from '../contexts/CommunicationContext';
import { api } from '../services/api';
import type { SessionPrompt, SessionPromptAnswer } from '../types/session-prompts';

/**
 * How often the list is loaded again, for prompts settled while the connection was down. A prompt
 * that comes or is settled arrives over the WebSocket at once.
 */
const RELOAD_MS = 30_000;

export interface UseSessionPromptsResult {
  /** The prompts that wait for an answer, oldest first. */
  prompts: SessionPrompt[];
  loading: boolean;
  error: string | null;
  /** Answer a prompt. Rethrows, so that the prompt can show why it failed. */
  answer: (id: string, answer: SessionPromptAnswer) => Promise<void>;
}

function byAge(a: SessionPrompt, b: SessionPrompt): number {
  return a.createdAt.localeCompare(b.createdAt);
}

/** The permission prompts and questions of the Claude Code sessions that wait for the user. */
export function useSessionPrompts(): UseSessionPromptsResult {
  const [prompts, setPrompts] = useState<SessionPrompt[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const { subscribeSessionPrompts } = useCommunicationActions();

  /** Take a prompt as it is now: keep it while it waits, drop it once it is settled. */
  const take = useCallback((changed: SessionPrompt) => {
    setPrompts((current) => {
      const others = current.filter((prompt) => prompt.id !== changed.id);
      return changed.status === 'pending' ? [...others, changed].sort(byAge) : others;
    });
  }, []);

  const load = useCallback(async () => {
    try {
      setPrompts([...(await api.prompts.list())].sort(byAge));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
    const timer = setInterval(() => {
      if (!document.hidden) void load();
    }, RELOAD_MS);
    return () => { clearInterval(timer); };
  }, [load]);

  useEffect(() => subscribeSessionPrompts(take), [subscribeSessionPrompts, take]);

  const answer = useCallback(async (id: string, given: SessionPromptAnswer) => {
    try {
      take(await api.prompts.answer(id, given));
    } catch (err) {
      // Settled meanwhile, most likely at the Mac: load what is still open.
      void load();
      throw err;
    }
  }, [take, load]);

  return { prompts, loading, error, answer };
}
