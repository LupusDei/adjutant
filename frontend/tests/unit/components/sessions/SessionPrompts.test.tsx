/** Answering the permission prompts and questions of sessions on the Sessions screen. */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within, waitFor } from '@testing-library/react';

import { SessionPrompts, SessionPromptsBadge } from '../../../../src/components/sessions/SessionPrompts';
import type { SessionPrompt, SessionPromptAnswer } from '../../../../src/types/session-prompts';
import { PENDING_COMMAND, PENDING_QUESTION } from '../../../fixtures/session-prompts';

const state = vi.hoisted(() => ({
  prompts: [] as SessionPrompt[],
  answer: vi.fn<(id: string, answer: SessionPromptAnswer) => Promise<void>>(),
}));
vi.mock('../../../../src/hooks/useSessionPrompts', () => ({
  useSessionPrompts: () => ({ prompts: state.prompts, loading: false, error: null, answer: state.answer }),
}));

const NOW = Date.parse('2026-12-16T23:00:32.700Z');

beforeEach(() => {
  state.prompts = [PENDING_COMMAND, PENDING_QUESTION];
  state.answer.mockReset().mockResolvedValue(undefined);
});

function card(name: RegExp): HTMLElement {
  return screen.getByRole('listitem', { name });
}

describe('SessionPrompts', () => {
  it('should say how many prompts wait, which session asks, and what it wants to do', () => {
    render(<SessionPrompts now={NOW} />);

    expect(screen.getByRole('heading', { name: /waiting for your answer\s*2/i })).toBeTruthy();
    const command = card(/touch made-by-mock/);
    expect(within(command).getByText('corner-shop-1dea wants to run:')).toBeTruthy();
    expect(within(command).getByText('touch made-by-mock.txt && ls')).toBeTruthy();
    expect(within(command).getByText('Create a file and list the folder')).toBeTruthy();
    expect(within(command).getByText('corner-shop')).toBeTruthy();
    expect(within(command).getByText('1 min ago')).toBeTruthy();
  });

  it('should show nothing when no session waits', () => {
    state.prompts = [];
    const { container } = render(<SessionPrompts />);

    expect(container.innerHTML).toBe('');
  });

  it.each([
    ['ALLOW', { choice: 'allow' }],
    ['DENY', { choice: 'deny' }],
    ['Accept edits from now on', { choice: 'always', index: 1 }],
  ])('should send %s', (button, answer) => {
    render(<SessionPrompts />);

    fireEvent.click(within(card(/touch made-by-mock/)).getByRole('button', { name: button }));

    expect(state.answer).toHaveBeenCalledWith(PENDING_COMMAND.id, answer);
  });

  it('should answer a question with the option chosen', () => {
    render(<SessionPrompts />);

    fireEvent.click(within(card(/Which database/)).getByRole('button', { name: /Postgres/ }));

    expect(state.answer).toHaveBeenCalledWith(PENDING_QUESTION.id, {
      choice: 'answer',
      answers: { 'Which database should the shop use?': 'Postgres' },
    });
  });

  it('should send an answer of the user\'s own', () => {
    render(<SessionPrompts />);
    const question = card(/Which database/);

    fireEvent.change(within(question).getByRole('textbox'), { target: { value: 'Whatever is cheapest' } });
    fireEvent.click(within(question).getByRole('button', { name: 'SEND ANSWER' }));

    expect(state.answer).toHaveBeenCalledWith(PENDING_QUESTION.id, {
      choice: 'answer',
      answers: { 'Which database should the shop use?': 'Whatever is cheapest' },
    });
  });

  it('should collect the options of a multi-select question until it is sent', () => {
    const question = PENDING_QUESTION.questions[0]!;
    state.prompts = [{ ...PENDING_QUESTION, questions: [{ ...question, multiSelect: true }] }];
    render(<SessionPrompts />);

    const send = screen.getByRole('button', { name: 'SEND ANSWER' });
    expect((send as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: /SQLite/ }));
    fireEvent.click(screen.getByRole('button', { name: /Postgres/ }));
    fireEvent.click(send);

    expect(state.answer).toHaveBeenCalledWith(PENDING_QUESTION.id, {
      choice: 'answer',
      answers: { 'Which database should the shop use?': ['SQLite', 'Postgres'] },
    });
  });

  it('should say why an answer failed, and let the user try again', async () => {
    state.answer.mockRejectedValue(new Error('This was settled already: Answered elsewhere'));
    render(<SessionPrompts />);
    const command = card(/touch made-by-mock/);

    fireEvent.click(within(command).getByRole('button', { name: 'ALLOW' }));

    expect((await within(command).findByRole('alert')).textContent).toBe('This was settled already: Answered elsewhere');
    await waitFor(() => { expect((within(command).getByRole('button', { name: 'ALLOW' }) as HTMLButtonElement).disabled).toBe(false); });
  });

  it('should open the chat of the session that asks', () => {
    const onOpenChat = vi.fn();
    render(<SessionPrompts onOpenChat={onOpenChat} />);

    fireEvent.click(within(card(/touch made-by-mock/)).getByRole('button', { name: 'corner-shop-1dea' }));

    expect(onOpenChat).toHaveBeenCalledWith('corner-shop-1dea');
  });
});

describe('SessionPromptsBadge', () => {
  it('should count the prompts that wait', () => {
    render(<SessionPromptsBadge />);

    expect(screen.getByText('2')).toBeTruthy();
  });

  it('should not show without prompts', () => {
    state.prompts = [];
    const { container } = render(<SessionPromptsBadge />);

    expect(container.innerHTML).toBe('');
  });
});
