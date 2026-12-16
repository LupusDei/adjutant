import React, { useState } from 'react';

import { useSessionPrompts } from '../../hooks/useSessionPrompts';
import type { SessionPrompt, SessionPromptAnswer, SessionPromptQuestion } from '../../types/session-prompts';
import { formatAge } from '../tasks/task-format';
import './SessionPrompts.css';

export interface SessionPromptsProps {
  /** Opens the chat with the agent a session is. */
  onOpenChat?: ((agentId: string) => void) | undefined;
  now?: number | undefined;
}

type Send = (answer: SessionPromptAnswer) => void;

/** What a permission prompt asks for, as a sentence start. */
function wants(prompt: SessionPrompt): string {
  switch (prompt.toolName) {
    case 'Bash':
    case 'PowerShell':
      return 'wants to run';
    case 'Edit':
    case 'MultiEdit':
    case 'Write':
    case 'NotebookEdit':
      return 'wants to change';
    case 'WebFetch':
      return 'wants to open';
    default:
      return `wants to use ${prompt.toolLabel}`;
  }
}

function PermissionBody({ prompt, busy, send }: { prompt: SessionPrompt; busy: boolean; send: Send }) {
  return (
    <>
      <pre className="prompt-summary">{prompt.summary}</pre>
      {prompt.description !== null && <p className="prompt-description">{prompt.description}</p>}
      <div className="prompt-actions">
        <button type="button" className="prompt-button prompt-allow" disabled={busy} onClick={() => { send({ choice: 'allow' }); }}>
          ALLOW
        </button>
        <button type="button" className="prompt-button prompt-deny" disabled={busy} onClick={() => { send({ choice: 'deny' }); }}>
          DENY
        </button>
        {prompt.always.map((choice) => (
          <button
            key={choice.index}
            type="button"
            className="prompt-button prompt-always"
            disabled={busy}
            onClick={() => { send({ choice: 'always', index: choice.index }); }}
          >
            {choice.label}
          </button>
        ))}
      </div>
    </>
  );
}

/** One question: its options, and a text of one's own. */
function QuestionField({
  question,
  chosen,
  busy,
  onChange,
  onPick,
}: {
  question: SessionPromptQuestion;
  chosen: string[];
  busy: boolean;
  onChange: (labels: string[]) => void;
  /** Set when choosing an option answers the whole prompt. */
  onPick: ((label: string) => void) | undefined;
}) {
  const [own, setOwn] = useState('');
  const toggle = (label: string) => {
    if (onPick) { onPick(label); return; }
    if (!question.multiSelect) { onChange([label]); return; }
    onChange(chosen.includes(label) ? chosen.filter((l) => l !== label) : [...chosen, label]);
  };

  return (
    <fieldset className="prompt-question" disabled={busy}>
      <legend>
        {question.header !== null && <span className="prompt-question-header">{question.header}</span>}
        {question.question}
        {question.multiSelect && <span className="prompt-question-hint"> (pick any)</span>}
      </legend>
      <div className="prompt-options">
        {question.options.map((option) => (
          <button
            key={option.label}
            type="button"
            className={`prompt-option ${chosen.includes(option.label) ? 'chosen' : ''}`}
            aria-pressed={chosen.includes(option.label)}
            onClick={() => { toggle(option.label); }}
          >
            <span className="prompt-option-label">{option.label}</span>
            {option.description !== null && <span className="prompt-option-description">{option.description}</span>}
          </button>
        ))}
      </div>
      <input
        className="prompt-own"
        type="text"
        placeholder="Or write your own answer"
        aria-label={`Your own answer to: ${question.question}`}
        value={own}
        onChange={(event) => {
          setOwn(event.target.value);
          onChange(event.target.value.trim() === '' ? [] : [event.target.value]);
        }}
      />
    </fieldset>
  );
}

function QuestionBody({ prompt, busy, send }: { prompt: SessionPrompt; busy: boolean; send: Send }) {
  const [chosen, setChosen] = useState<Record<string, string[]>>({});
  const only = prompt.questions.length === 1 ? prompt.questions[0] : undefined;
  // One question with one answer: choosing an option sends it.
  const answersAtOnce = only !== undefined && !only.multiSelect;
  const complete = prompt.questions.every((question) => (chosen[question.question] ?? []).length > 0);

  const submit = () => {
    const answers: Record<string, string | string[]> = {};
    for (const question of prompt.questions) {
      const labels = chosen[question.question] ?? [];
      answers[question.question] = question.multiSelect ? labels : (labels[0] ?? '');
    }
    send({ choice: 'answer', answers });
  };

  return (
    <>
      {prompt.questions.map((question) => (
        <QuestionField
          key={question.question}
          question={question}
          chosen={chosen[question.question] ?? []}
          busy={busy}
          onChange={(labels) => { setChosen((current) => ({ ...current, [question.question]: labels })); }}
          onPick={answersAtOnce ? (label) => { send({ choice: 'answer', answers: { [question.question]: label } }); } : undefined}
        />
      ))}
      <div className="prompt-actions">
        {(!answersAtOnce || complete) && (
          <button type="button" className="prompt-button prompt-allow" disabled={busy || !complete} onClick={submit}>
            SEND ANSWER
          </button>
        )}
        <button type="button" className="prompt-button prompt-deny" disabled={busy} onClick={() => { send({ choice: 'deny' }); }}>
          SKIP
        </button>
      </div>
    </>
  );
}

function PromptCard({ prompt, now, onOpenChat, answer }: {
  prompt: SessionPrompt;
  now: number | undefined;
  onOpenChat: ((agentId: string) => void) | undefined;
  answer: (id: string, given: SessionPromptAnswer) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const send: Send = (given) => {
    setBusy(true);
    setFailure(null);
    answer(prompt.id, given).catch((err: unknown) => {
      setFailure(err instanceof Error ? err.message : String(err));
      setBusy(false);
    });
  };

  return (
    <li className={`prompt-card prompt-card-${prompt.kind}`} aria-label={`${prompt.agentId}: ${prompt.summary}`}>
      <header className="prompt-head">
        <span className="prompt-kind">{prompt.kind === 'question' ? 'QUESTION' : 'PERMISSION'}</span>
        <button type="button" className="prompt-agent" onClick={() => onOpenChat?.(prompt.agentId)}>
          {prompt.agentId}
        </button>
        {prompt.projectName !== null && <span className="prompt-project">{prompt.projectName}</span>}
        <span className="prompt-age" title={prompt.createdAt}>{formatAge(prompt.createdAt, now)}</span>
      </header>
      <p className="prompt-asks">
        {prompt.kind === 'question' ? `${prompt.agentId} asks:` : `${prompt.agentId} ${wants(prompt)}:`}
      </p>
      {prompt.kind === 'question'
        ? <QuestionBody prompt={prompt} busy={busy} send={send} />
        : <PermissionBody prompt={prompt} busy={busy} send={send} />}
      {failure !== null && <p className="prompt-failure" role="alert">{failure}</p>}
    </li>
  );
}

/**
 * The permission prompts and questions that sessions wait on, oldest first. The session shows its
 * own dialog too, at the Mac and in the Claude app, and whichever answers first decides: a prompt
 * answered there leaves this list by itself.
 */
export function SessionPrompts({ onOpenChat, now }: SessionPromptsProps) {
  const { prompts, answer } = useSessionPrompts();
  if (prompts.length === 0) return null;

  return (
    <section className="session-prompts" aria-label="Waiting for your answer">
      <h3 className="session-prompts-heading">
        WAITING FOR YOUR ANSWER <span className="session-prompts-count">{prompts.length}</span>
      </h3>
      <ul className="session-prompts-list">
        {prompts.map((prompt) => (
          <PromptCard key={prompt.id} prompt={prompt} now={now} onOpenChat={onOpenChat} answer={answer} />
        ))}
      </ul>
    </section>
  );
}

/** The number of prompts that wait for an answer, on the SESSIONS tab. */
export const SessionPromptsBadge = React.memo(function SessionPromptsBadge() {
  const { prompts } = useSessionPrompts();
  if (prompts.length === 0) return null;
  return (
    <span className="nav-tab-badge session-prompts-badge" title="Sessions waiting for your answer">
      {prompts.length > 99 ? '99+' : prompts.length}
    </span>
  );
});
