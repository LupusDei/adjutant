import { useEffect, useMemo, useState, type SyntheticEvent } from 'react';

import { api } from '../../services/api';
import type { ClaudeSession, ProjectInfo, SessionPermissionMode, SessionStartOptions } from '../../types';
import { formatAge } from '../tasks/task-format';
import './StartSession.css';

const MODES: { value: SessionPermissionMode; label: string; hint: string }[] = [
  { value: 'ask', label: 'ASK ME', hint: 'Claude asks before it edits files or runs commands. Answer here or in the Claude app.' },
  { value: 'auto', label: 'AUTO', hint: 'Claude decides most actions itself and asks only about risky ones.' },
  { value: 'bypass', label: 'BYPASS', hint: 'Claude never asks. Only for a project where anything may run.' },
];

type Persona = SessionStartOptions['personas'][number];

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * The form that starts a Claude Code session on the Mac: in which project, as which persona, how
 * it asks permission, and whether it continues the persona's last conversation there. Starting
 * waits until the session reported, which can take half a minute; if Claude Code got stuck at a
 * question it asks only once, the error says what to do.
 */
function StartSessionSheet({ onClose, onStarted }: { onClose: () => void; onStarted: ((session: ClaudeSession) => void) | undefined }) {
  const [projects, setProjects] = useState<ProjectInfo[]>([]);
  const [options, setOptions] = useState<SessionStartOptions | null>(null);
  const [projectId, setProjectId] = useState('');
  const [personaId, setPersonaId] = useState('');
  const [mode, setMode] = useState<SessionPermissionMode>('ask');
  const [resume, setResume] = useState(true);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    Promise.all([api.projects.list(), api.sessions.startOptions()])
      .then(([loadedProjects, loadedOptions]) => {
        if (!current) return;
        setProjects(loadedProjects);
        setOptions(loadedOptions);
        setProjectId((chosen) => chosen || (loadedProjects[0]?.id ?? ''));
      })
      .catch((err: unknown) => {
        if (current) setError(message(err));
      });
    return () => { current = false; };
  }, []);

  const persona: Persona | undefined = options?.personas.find((p) => p.id === personaId);
  const last = useMemo(
    () => persona?.lastConversations.find((conversation) => conversation.projectId === projectId),
    [persona, projectId],
  );
  const blocked = options !== null && !options.claude.ready;

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    if (projectId === '' || starting) return;
    setStarting(true);
    setError(null);
    api.sessions
      .start({ projectId, personaId: personaId === '' ? null : personaId, permissionMode: mode, resume: last !== undefined && resume })
      .then(({ session }) => {
        onStarted?.(session);
        onClose();
      })
      .catch((err: unknown) => {
        setError(message(err));
        setStarting(false);
      });
  };

  return (
    <div className="start-session-backdrop" onClick={onClose}>
      <form
        className="start-session"
        role="dialog"
        aria-label="Start a session"
        onSubmit={submit}
        onClick={(event) => { event.stopPropagation(); }}
      >
        <h3 className="start-session-heading">START A SESSION</h3>

        {blocked && <p className="start-session-problem" role="alert">{options.claude.problem}</p>}

        <label className="start-session-field">
          <span>PROJECT</span>
          <select value={projectId} onChange={(event) => { setProjectId(event.target.value); }} required>
            {projects.map((project) => (
              <option key={project.id} value={project.id}>{project.name}</option>
            ))}
          </select>
        </label>

        <label className="start-session-field">
          <span>PERSONA</span>
          <select value={personaId} onChange={(event) => { setPersonaId(event.target.value); }}>
            <option value="">None</option>
            {options?.personas.map((p) => (
              <option key={p.id} value={p.id} disabled={p.sessionId !== null}>
                {p.sessionId !== null ? `${p.name} (in a session)` : p.name}
              </option>
            ))}
          </select>
        </label>
        {persona !== undefined && persona.description !== '' && <p className="start-session-hint">{persona.description}</p>}

        <fieldset className="start-session-modes">
          <legend>PERMISSION</legend>
          {MODES.map((option) => (
            <label key={option.value} className={`start-session-mode${option.value === 'bypass' ? ' start-session-mode-danger' : ''}`}>
              <input
                type="radio"
                name="permission-mode"
                value={option.value}
                checked={mode === option.value}
                onChange={() => { setMode(option.value); }}
              />
              <span className="start-session-mode-label">{option.label}</span>
              <span className="start-session-hint">{option.hint}</span>
            </label>
          ))}
        </fieldset>

        {persona !== undefined && last !== undefined && (
          <label className="start-session-resume">
            <input type="checkbox" checked={resume} onChange={(event) => { setResume(event.target.checked); }} />
            Continue {persona.name}&apos;s last conversation here ({formatAge(last.at)})
          </label>
        )}

        {error !== null && <p className="start-session-error" role="alert">{error}</p>}

        <div className="start-session-actions">
          <button type="button" onClick={onClose} disabled={starting}>CANCEL</button>
          <button type="submit" className="start-session-go" disabled={starting || blocked || projectId === ''}>
            {starting ? 'STARTING… UP TO 30 SECONDS' : 'START'}
          </button>
        </div>
      </form>
    </div>
  );
}

/** The button that opens the start form, for the header of the Sessions view. */
export function StartSession({ onStarted }: { onStarted?: (session: ClaudeSession) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="sessions-start" onClick={() => { setOpen(true); }}>
        START SESSION
      </button>
      {open && <StartSessionSheet onClose={() => { setOpen(false); }} onStarted={onStarted} />}
    </>
  );
}
