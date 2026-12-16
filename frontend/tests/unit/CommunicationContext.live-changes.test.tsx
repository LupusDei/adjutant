/** Tests that task and question changes pushed by the server reach their subscribers. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import type { ReactNode } from 'react';

import {
  CommunicationProvider,
  useCommunicationActions,
  type IncomingChatMessage,
} from '../../src/contexts/CommunicationContext';
import type { TaskEvent } from '../../src/types/tasks';
import { makeTask } from '../fixtures/tasks';
import { PENDING_COMMAND } from '../fixtures/session-prompts';

let socket: FakeSocket | null = null;

class FakeSocket {
  static readonly OPEN = 1;
  readyState = FakeSocket.OPEN;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public url: string) {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    socket = this;
  }
  send() { /* no server on the other end */ }
  close() { /* nothing to release */ }
  push(message: unknown) {
    this.onmessage?.({ data: JSON.stringify(message) });
  }
}

beforeEach(() => {
  localStorage.clear();
  socket = null;
  vi.stubGlobal('WebSocket', FakeSocket);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function setup() {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <CommunicationProvider>{children}</CommunicationProvider>
  );
  const { result } = renderHook(() => useCommunicationActions(), { wrapper });
  const events: TaskEvent[] = [];
  const chat: IncomingChatMessage[] = [];
  const questionsChanged = vi.fn();
  const unsubscribers: (() => void)[] = [];
  act(() => {
    unsubscribers.push(
      result.current.subscribeTasks((event) => { events.push(event); }),
      result.current.subscribeQuestions(questionsChanged),
    );
    result.current.subscribe((message) => { chat.push(message); });
  });
  const unsubscribe = () => { act(() => { unsubscribers.forEach((stop) => { stop(); }); }); };
  return { events, questionsChanged, chat, unsubscribe };
}

describe('CommunicationContext task events', () => {
  it('should deliver created and updated tasks with the full task', () => {
    const { events } = setup();
    const task = makeTask({ status: 'in_progress' });

    act(() => {
      socket?.push({ type: 'task:created', projectId: 'proj-1', task: makeTask() });
      socket?.push({ type: 'task:updated', projectId: 'proj-1', task });
    });

    expect(events).toEqual([
      { type: 'task:created', projectId: 'proj-1', task: makeTask() },
      { type: 'task:updated', projectId: 'proj-1', task },
    ]);
  });

  it('should deliver the ids of deleted tasks', () => {
    const { events } = setup();

    act(() => { socket?.push({ type: 'task:deleted', projectId: 'proj-1', taskIds: ['T-1', 'T-2'] }); });

    expect(events).toEqual([{ type: 'task:deleted', projectId: 'proj-1', taskIds: ['T-1', 'T-2'] }]);
  });

  it('should ignore a malformed event and keep task events out of chat', () => {
    const { events, chat } = setup();

    act(() => {
      socket?.push({ type: 'task:updated', projectId: 'proj-1' });
      socket?.push({ type: 'task:deleted', taskIds: ['T-1'] });
      socket?.push({ type: 'task:created', projectId: 'proj-1', task: makeTask() });
    });

    expect(events).toHaveLength(1);
    expect(chat).toEqual([]);
  });

  it('should stop delivering when unsubscribed', () => {
    const { events, unsubscribe } = setup();

    unsubscribe();
    act(() => { socket?.push({ type: 'task:created', projectId: 'proj-1', task: makeTask() }); });

    expect(events).toEqual([]);
  });
});

describe('CommunicationContext question events', () => {
  it.each(['question:new', 'question:answered', 'question:dismissed'])(
    'should tell subscribers when %s arrives, and keep it out of chat',
    (type) => {
      const { questionsChanged, chat } = setup();

      act(() => { socket?.push({ type, questionId: 'q-1', projectId: 'proj-1', agentId: 'raynor' }); });

      expect(questionsChanged).toHaveBeenCalledTimes(1);
      expect(chat).toEqual([]);
    },
  );

  it('should stop telling subscribers when they unsubscribe', () => {
    const { questionsChanged, unsubscribe } = setup();

    unsubscribe();
    act(() => { socket?.push({ type: 'question:new', questionId: 'q-1' }); });

    expect(questionsChanged).not.toHaveBeenCalled();
  });
});

describe('CommunicationContext Claude session events', () => {
  /** As the server sends it when a session's hooks report (backend/src/services/claude-session-service.ts). */
  const session = {
    id: '5a3c0f7e-1b2d-4e8f-9a6b-0c1d2e3f4a5b',
    agentId: 'adjutant-4a5b',
    projectId: 'proj-1',
    projectName: 'adjutant',
    cwd: '/Users/me/code/adjutant',
    title: 'Fix the login',
    status: 'working' as const,
    startedAt: '2026-12-16T09:00:00.000Z',
    lastActivityAt: '2026-12-16T09:05:00.000Z',
    endedAt: null,
    remoteUrl: null,
  };

  it('should hand subscribers the session, and keep it out of chat', () => {
    const { result } = renderHook(() => useCommunicationActions(), {
      wrapper: ({ children }: { children: ReactNode }) => <CommunicationProvider>{children}</CommunicationProvider>,
    });
    const seen: unknown[] = [];
    const chat: IncomingChatMessage[] = [];
    act(() => {
      result.current.subscribeSessions((changed) => { seen.push(changed); });
      result.current.subscribe((message) => { chat.push(message); });
    });

    act(() => {
      socket?.push({ type: 'claude_session', claudeSession: session });
      socket?.push({ type: 'claude_session' });
    });

    expect(seen).toEqual([session]);
    expect(chat).toEqual([]);
  });

  it('should stop handing them over when unsubscribed', () => {
    const { result } = renderHook(() => useCommunicationActions(), {
      wrapper: ({ children }: { children: ReactNode }) => <CommunicationProvider>{children}</CommunicationProvider>,
    });
    const seen: unknown[] = [];
    let stop = () => {};
    act(() => { stop = result.current.subscribeSessions((changed) => { seen.push(changed); }); });

    act(() => { stop(); });
    act(() => { socket?.push({ type: 'claude_session', claudeSession: session }); });

    expect(seen).toEqual([]);
  });
});

describe('permission prompts and questions of sessions', () => {
  it('should hand subscribers the prompt, and keep it out of chat', () => {
    const { result } = renderHook(() => useCommunicationActions(), {
      wrapper: ({ children }: { children: ReactNode }) => <CommunicationProvider>{children}</CommunicationProvider>,
    });
    const seen: unknown[] = [];
    const chat: IncomingChatMessage[] = [];
    act(() => {
      result.current.subscribeSessionPrompts((prompt) => { seen.push(prompt); });
      result.current.subscribe((message) => { chat.push(message); });
    });

    act(() => {
      socket?.push({ type: 'session_prompt', sessionPrompt: PENDING_COMMAND });
      socket?.push({ type: 'session_prompt' });
    });

    expect(seen).toEqual([PENDING_COMMAND]);
    expect(chat).toEqual([]);
  });
});
