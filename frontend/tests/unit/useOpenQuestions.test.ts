/**
 * useOpenQuestions hook tests (adj-181.4.1)
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { useOpenQuestions } from '../../src/hooks/useOpenQuestions';

// ── Mock api module ─────────────────────────────────────────────────────────
vi.mock('../../src/services/api', () => {
  const apiObj = {
    questions: {
      list: vi.fn(),
      answer: vi.fn(),
      dismiss: vi.fn(),
    },
  };
  return { api: apiObj, default: apiObj };
});

// ── Mock CommunicationContext ───────────────────────────────────────────────
const live = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  return {
    listeners,
    /** What the server does when a question is filed, answered or dismissed. */
    questionsChanged: () => { listeners.forEach((listener) => { listener(); }); },
    actions: {
      subscribeQuestions: (listener: () => void) => {
        listeners.add(listener);
        return () => { listeners.delete(listener); };
      },
    },
  };
});
vi.mock('../../src/contexts/CommunicationContext', () => ({
  useCommunicationActions: () => live.actions,
}));

import { api } from '../../src/services/api';
import type { AgentQuestion } from '../../src/types/questions';

// ── Helpers ─────────────────────────────────────────────────────────────────

function makeQuestion(overrides: Partial<AgentQuestion> = {}): AgentQuestion {
  return {
    id: `q-${Math.random().toString(36).slice(2, 8)}`,
    projectId: 'proj-uuid-123',
    agentId: 'agent-1',
    body: 'What should I do about X?',
    context: 'I tried Y and Z but neither worked.',
    category: 'decision',
    suggestedOptions: ['Option A', 'Option B'],
    urgency: 'normal',
    status: 'open',
    answerBody: null,
    chosenOption: null,
    answeredBy: null,
    taskId: null,
    conversationId: 'conv-1',
    createdAt: '2026-05-31T10:00:00Z',
    answeredAt: null,
    updatedAt: '2026-05-31T10:00:00Z',
    ...overrides,
  };
}

const listFn = () => vi.mocked(api.questions.list);
const answerFn = () => vi.mocked(api.questions.answer);
const dismissFn = () => vi.mocked(api.questions.dismiss);

beforeEach(() => {
  vi.clearAllMocks();
  live.listeners.clear();
  listFn().mockResolvedValue([]);
  answerFn().mockResolvedValue(undefined);
  dismissFn().mockResolvedValue(undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

// ── Tests ────────────────────────────────────────────────────────────────────

describe('useOpenQuestions', () => {
  describe('initial load', () => {
    it('should fetch open questions on mount and populate the list', async () => {
      const q1 = makeQuestion({ urgency: 'blocking', body: 'Critical blocker' });
      const q2 = makeQuestion({ urgency: 'normal', body: 'Normal question' });
      listFn().mockResolvedValue([q1, q2]);

      const { result } = renderHook(() => useOpenQuestions());

      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      expect(listFn()).toHaveBeenCalledWith({ status: 'open' });
      expect(result.current.questions).toHaveLength(2);
      expect(result.current.questions[0]!.id).toBe(q1.id);
    });

    it('should start in loading state', () => {
      const { result } = renderHook(() => useOpenQuestions());
      expect(result.current.loading).toBe(true);
    });

    it('should surface error string when API fetch fails', async () => {
      listFn().mockRejectedValue(new Error('API down'));

      const { result } = renderHook(() => useOpenQuestions());

      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      expect(result.current.error).toBe('API down');
      expect(result.current.questions).toHaveLength(0);
    });
  });

  describe('live updates', () => {
    async function renderLoaded(questions: AgentQuestion[]) {
      listFn().mockResolvedValue(questions);
      const view = renderHook(() => useOpenQuestions());
      await waitFor(() => { expect(view.result.current.loading).toBe(false); });
      return view;
    }

    it('should load the whole question, with its answer options, when one is filed', async () => {
      const { result } = await renderLoaded([]);
      const filed = makeQuestion({ id: 'q-new', suggestedOptions: ['Ship it', 'Wait'] });
      listFn().mockResolvedValue([filed]);

      act(() => { live.questionsChanged(); });

      await waitFor(() => { expect(result.current.questions).toEqual([filed]); });
      expect(result.current.openCount).toBe(1);
    });

    it('should drop a question when it is answered or dismissed somewhere else', async () => {
      const staying = makeQuestion({ id: 'q-staying' });
      const { result } = await renderLoaded([makeQuestion({ id: 'q-answered' }), staying]);
      listFn().mockResolvedValue([staying]);

      act(() => { live.questionsChanged(); });

      await waitFor(() => { expect(result.current.questions).toEqual([staying]); });
    });

    it('should keep the active filters when questions change', async () => {
      const { result } = await renderLoaded([]);
      act(() => {
        result.current.setUrgencyFilter('blocking');
        result.current.setAgentFilter('agent-alpha');
      });
      await waitFor(() => { expect(result.current.loading).toBe(false); });
      listFn().mockClear();

      act(() => { live.questionsChanged(); });

      await waitFor(() => { expect(listFn()).toHaveBeenCalledTimes(1); });
      expect(listFn()).toHaveBeenCalledWith({
        status: 'open', urgency: 'blocking', agentId: 'agent-alpha',
      });
    });

    it('should keep the list on screen while it reloads', async () => {
      const question = makeQuestion();
      const { result } = await renderLoaded([question]);
      listFn().mockReturnValue(new Promise(() => undefined));

      act(() => { live.questionsChanged(); });

      expect(result.current.loading).toBe(false);
      expect(result.current.questions).toEqual([question]);
    });

    it('should ignore an older response when a newer one arrived first', async () => {
      const { result } = await renderLoaded([]);
      let finishOlder: (questions: AgentQuestion[]) => void = () => undefined;
      listFn().mockReturnValueOnce(new Promise((resolve) => { finishOlder = resolve; }));
      const newest = makeQuestion({ id: 'q-newest' });
      listFn().mockResolvedValueOnce([newest]);

      act(() => { live.questionsChanged(); });
      act(() => { live.questionsChanged(); });
      await waitFor(() => { expect(result.current.questions).toEqual([newest]); });
      await act(async () => { finishOlder([makeQuestion({ id: 'q-outdated' })]); });

      expect(result.current.questions).toEqual([newest]);
    });

    it('should stop listening when the view goes away', async () => {
      const { unmount } = await renderLoaded([]);

      unmount();

      expect(live.listeners.size).toBe(0);
    });
  });

  describe('answer — chosenOption', () => {
    it('should call answer API with chosenOption and remove question from open list', async () => {
      const q = makeQuestion({ id: 'q-opt', suggestedOptions: ['Yes', 'No'] });
      listFn().mockResolvedValue([q]);

      const { result } = renderHook(() => useOpenQuestions());

      await waitFor(() => {
        expect(result.current.questions).toHaveLength(1);
      });

      await act(async () => {
        await result.current.answer('q-opt', { chosenOption: 'Yes' });
      });

      expect(answerFn()).toHaveBeenCalledWith('q-opt', { chosenOption: 'Yes' });
      expect(result.current.questions).toHaveLength(0);
    });
  });

  describe('answer — free text', () => {
    it('should call answer API with answerBody and remove question from open list', async () => {
      const q = makeQuestion({ id: 'q-text' });
      listFn().mockResolvedValue([q]);

      const { result } = renderHook(() => useOpenQuestions());

      await waitFor(() => {
        expect(result.current.questions).toHaveLength(1);
      });

      await act(async () => {
        await result.current.answer('q-text', { answerBody: 'My free-text answer' });
      });

      expect(answerFn()).toHaveBeenCalledWith('q-text', { answerBody: 'My free-text answer' });
      expect(result.current.questions).toHaveLength(0);
    });

    it('should set error state when answer API fails', async () => {
      const q = makeQuestion({ id: 'q-err' });
      listFn().mockResolvedValue([q]);
      answerFn().mockRejectedValue(new Error('Answer failed'));

      const { result } = renderHook(() => useOpenQuestions());

      await waitFor(() => {
        expect(result.current.questions).toHaveLength(1);
      });

      await act(async () => {
        try {
          await result.current.answer('q-err', { answerBody: 'text' });
        } catch {
          // Expected — hook rethrows for caller awareness
        }
      });

      expect(result.current.error).toBe('Answer failed');
      // Question stays in list on error
      expect(result.current.questions).toHaveLength(1);
    });
  });

  describe('dismiss', () => {
    it('should call dismiss API and remove question from open list', async () => {
      const q = makeQuestion({ id: 'q-dis' });
      listFn().mockResolvedValue([q]);

      const { result } = renderHook(() => useOpenQuestions());

      await waitFor(() => {
        expect(result.current.questions).toHaveLength(1);
      });

      await act(async () => {
        await result.current.dismiss('q-dis');
      });

      expect(dismissFn()).toHaveBeenCalledWith('q-dis');
      expect(result.current.questions).toHaveLength(0);
    });

    it('should set error state when dismiss API fails', async () => {
      const q = makeQuestion({ id: 'q-dis-err' });
      listFn().mockResolvedValue([q]);
      dismissFn().mockRejectedValue(new Error('Dismiss failed'));

      const { result } = renderHook(() => useOpenQuestions());

      await waitFor(() => {
        expect(result.current.questions).toHaveLength(1);
      });

      await act(async () => {
        try {
          await result.current.dismiss('q-dis-err');
        } catch {
          // Expected — hook rethrows for caller awareness
        }
      });

      expect(result.current.error).toBe('Dismiss failed');
      // Question stays in list on error
      expect(result.current.questions).toHaveLength(1);
    });
  });

  describe('filter state', () => {
    it('should re-fetch with category filter when setCategoryFilter is called', async () => {
      const { result } = renderHook(() => useOpenQuestions());

      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      act(() => {
        result.current.setCategoryFilter('decision');
      });

      await waitFor(() => {
        expect(listFn()).toHaveBeenCalledWith(
          expect.objectContaining({ status: 'open', category: 'decision' })
        );
      });
    });

    it('should re-fetch with agentId filter when setAgentFilter is called', async () => {
      const { result } = renderHook(() => useOpenQuestions());

      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      act(() => {
        result.current.setAgentFilter('agent-alpha');
      });

      await waitFor(() => {
        expect(listFn()).toHaveBeenCalledWith(
          expect.objectContaining({ status: 'open', agentId: 'agent-alpha' })
        );
      });
    });

    it('should re-fetch with urgency filter when setUrgencyFilter is called', async () => {
      const { result } = renderHook(() => useOpenQuestions());

      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      act(() => {
        result.current.setUrgencyFilter('blocking');
      });

      await waitFor(() => {
        expect(listFn()).toHaveBeenCalledWith(
          expect.objectContaining({ status: 'open', urgency: 'blocking' })
        );
      });
    });

    it('should expose current filter values', async () => {
      const { result } = renderHook(() => useOpenQuestions());

      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      expect(result.current.categoryFilter).toBe('all');
      expect(result.current.agentFilter).toBe('all');
      expect(result.current.urgencyFilter).toBe('all');

      act(() => {
        result.current.setCategoryFilter('approval');
      });

      expect(result.current.categoryFilter).toBe('approval');
    });
  });

  // ── adj-181.11: per-row error state ────────────────────────────────────────

  describe('per-row error state (adj-181.11)', () => {
    it('should rethrow answer error so the row can display it', async () => {
      const q = makeQuestion({ id: 'q-row-err' });
      listFn().mockResolvedValue([q]);
      answerFn().mockRejectedValue(new Error('Row answer failed'));

      const { result } = renderHook(() => useOpenQuestions());

      await waitFor(() => {
        expect(result.current.questions).toHaveLength(1);
      });

      let caughtError: Error | undefined;
      await act(async () => {
        try {
          await result.current.answer('q-row-err', { answerBody: 'text' });
        } catch (e) {
          caughtError = e as Error;
        }
      });

      // The hook rethrows so the row can display its own error
      expect(caughtError?.message).toBe('Row answer failed');
      // Question stays in list on error
      expect(result.current.questions).toHaveLength(1);
    });

    it('should rethrow dismiss error so the row can display it', async () => {
      const q = makeQuestion({ id: 'q-row-dis-err' });
      listFn().mockResolvedValue([q]);
      dismissFn().mockRejectedValue(new Error('Row dismiss failed'));

      const { result } = renderHook(() => useOpenQuestions());

      await waitFor(() => {
        expect(result.current.questions).toHaveLength(1);
      });

      let caughtError: Error | undefined;
      await act(async () => {
        try {
          await result.current.dismiss('q-row-dis-err');
        } catch (e) {
          caughtError = e as Error;
        }
      });

      // The hook rethrows so the row can display its own error
      expect(caughtError?.message).toBe('Row dismiss failed');
      // Question stays in list on error
      expect(result.current.questions).toHaveLength(1);
    });
  });

  // ── adj-181.13: open question count for badge ──────────────────────────────

  describe('open question count (adj-181.13)', () => {
    it('should expose openCount equal to the number of questions in the list', async () => {
      const q1 = makeQuestion({ id: 'q-cnt-1' });
      const q2 = makeQuestion({ id: 'q-cnt-2' });
      listFn().mockResolvedValue([q1, q2]);

      const { result } = renderHook(() => useOpenQuestions());

      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      expect(result.current.openCount).toBe(2);
    });

    it('should expose openCount of 0 when no questions exist', async () => {
      listFn().mockResolvedValue([]);

      const { result } = renderHook(() => useOpenQuestions());

      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      expect(result.current.openCount).toBe(0);
    });
  });
});
