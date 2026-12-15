/**
 * useOpenQuestions — the open agent questions, for the triage view and the tab badge.
 *
 * The server filters and orders them. The list loads on mount, when a filter changes,
 * and whenever a question is filed, answered or dismissed anywhere.
 */
import { useState, useEffect, useCallback, useRef } from 'react';

import { api } from '../services/api';
import { useCommunicationActions } from '../contexts/CommunicationContext';
import type {
  AgentQuestion,
  AnswerQuestionParams,
  QuestionCategory,
  QuestionUrgency,
} from '../types/questions';

type CategoryFilter = QuestionCategory | 'all';
type UrgencyFilter = QuestionUrgency | 'all';

export interface UseOpenQuestionsResult {
  questions: AgentQuestion[];
  /** Number of open questions — drives the QUESTIONS tab badge (adj-181.13). */
  openCount: number;
  loading: boolean;
  error: string | null;
  /** Current category filter value. 'all' means no filter. */
  categoryFilter: CategoryFilter;
  /** Current agent filter value. 'all' means no filter. */
  agentFilter: string;
  /** Current urgency filter value. 'all' means no filter. */
  urgencyFilter: UrgencyFilter;
  setCategoryFilter: (value: CategoryFilter) => void;
  setAgentFilter: (value: string) => void;
  setUrgencyFilter: (value: UrgencyFilter) => void;
  /** Answer a question — at least one of answerBody/chosenOption must be provided.
   *  Rethrows on failure so the calling row can display a per-row error (adj-181.11). */
  answer: (id: string, params: AnswerQuestionParams) => Promise<void>;
  /** Dismiss a question without answering it.
   *  Rethrows on failure so the calling row can display a per-row error (adj-181.11). */
  dismiss: (id: string) => Promise<void>;
  refresh: () => Promise<void>;
}

export function useOpenQuestions(): UseOpenQuestionsResult {
  const [questions, setQuestions] = useState<AgentQuestion[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('all');
  const [agentFilter, setAgentFilter] = useState('all');
  const [urgencyFilter, setUrgencyFilter] = useState<UrgencyFilter>('all');
  const latestRequestRef = useRef(0);

  const { subscribeQuestions } = useCommunicationActions();

  /** Load without hiding what is on screen. A response that is overtaken is dropped. */
  const load = useCallback(async () => {
    const request = ++latestRequestRef.current;
    const params: Parameters<typeof api.questions.list>[0] = { status: 'open' };
    if (categoryFilter !== 'all') params.category = categoryFilter;
    if (agentFilter !== 'all') params.agentId = agentFilter;
    if (urgencyFilter !== 'all') params.urgency = urgencyFilter;
    try {
      const data = await api.questions.list(params);
      if (request !== latestRequestRef.current) return;
      setQuestions(data);
      setError(null);
    } catch (err) {
      if (request !== latestRequestRef.current) return;
      setError(err instanceof Error ? err.message : String(err));
    }
    setLoading(false);
  }, [categoryFilter, agentFilter, urgencyFilter]);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    await load();
  }, [load]);

  useEffect(() => { void refresh(); }, [refresh]);

  useEffect(() => subscribeQuestions(() => { void load(); }), [subscribeQuestions, load]);

  // adj-181.11: answer and dismiss rethrow so each row can show its own error.

  const answer = useCallback(async (id: string, params: AnswerQuestionParams) => {
    try {
      await api.questions.answer(id, params);
      setQuestions((prev) => prev.filter((q) => q.id !== id));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      throw err;
    }
  }, []);

  const dismiss = useCallback(async (id: string) => {
    try {
      await api.questions.dismiss(id);
      setQuestions((prev) => prev.filter((q) => q.id !== id));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      throw err;
    }
  }, []);

  return {
    questions,
    openCount: questions.length,
    loading,
    error,
    categoryFilter,
    agentFilter,
    urgencyFilter,
    setCategoryFilter,
    setAgentFilter,
    setUrgencyFilter,
    answer,
    dismiss,
    refresh,
  };
}
