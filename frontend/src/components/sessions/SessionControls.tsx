import { useEffect, useState } from 'react';

import { api } from '../../services/api';
import type { ClaudeSession, SessionPermissionMode, SessionStartOptions } from '../../types';

const MODE_LABELS: Record<SessionPermissionMode, string> = { ask: 'ASKS', auto: 'AUTO', bypass: 'BYPASS' };

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Choose a persona for a running session, or take its persona away. */
function PersonaPicker({ session, onDone }: { session: ClaudeSession; onDone: () => void }) {
  const [personas, setPersonas] = useState<SessionStartOptions['personas'] | null>(null);
  const [chosen, setChosen] = useState(session.persona?.id ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    api.sessions
      .startOptions()
      .then((options) => { if (current) setPersonas(options.personas); })
      .catch((err: unknown) => { if (current) setError(message(err)); });
    return () => { current = false; };
  }, []);

  const apply = () => {
    setBusy(true);
    setError(null);
    api.sessions
      .setPersona(session.id, chosen === '' ? null : chosen)
      .then(onDone)
      .catch((err: unknown) => {
        setError(message(err));
        setBusy(false);
      });
  };

  return (
    <div className="session-persona-picker">
      <select aria-label="Persona" value={chosen} onChange={(event) => { setChosen(event.target.value); }} disabled={busy}>
        <option value="">No persona</option>
        {personas?.map((persona) => (
          <option key={persona.id} value={persona.id} disabled={persona.sessionId !== null && persona.sessionId !== session.id}>
            {persona.sessionId !== null && persona.sessionId !== session.id ? `${persona.name} (in a session)` : persona.name}
          </option>
        ))}
      </select>
      <button type="button" onClick={apply} disabled={busy || chosen === (session.persona?.id ?? '')}>APPLY</button>
      <button type="button" onClick={onDone} disabled={busy}>CANCEL</button>
      {error !== null && <span className="session-control-error" role="alert">{error}</span>}
    </div>
  );
}

/**
 * What a session row adds for sessions Adjutant knows more about: its persona, whether Adjutant
 * started it and how it asks permission, a way to give it a persona, and Stop for a session that
 * Adjutant started.
 */
export function SessionControls({ session }: { session: ClaudeSession }) {
  const [picking, setPicking] = useState(false);
  const [confirmStop, setConfirmStop] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const open = session.status !== 'ended';

  const stop = () => {
    if (!confirmStop) {
      setConfirmStop(true);
      return;
    }
    setStopping(true);
    setError(null);
    api.sessions
      .stop(session.id)
      .catch((err: unknown) => { setError(message(err)); })
      .finally(() => {
        setStopping(false);
        setConfirmStop(false);
      });
  };

  return (
    <div className="session-controls">
      {session.persona !== null && <span className="session-tag session-tag-persona">{session.persona.name}</span>}
      {session.startedByAdjutant && (
        <span className={`session-tag${session.permissionMode === 'bypass' ? ' session-tag-danger' : ''}`} title="Started by Adjutant">
          ADJUTANT{session.permissionMode !== null ? ` · ${MODE_LABELS[session.permissionMode]}` : ''}
        </span>
      )}
      {open && !picking && (
        <button type="button" className="session-control" onClick={() => { setPicking(true); }}>PERSONA</button>
      )}
      {open && session.startedByAdjutant && (
        <button type="button" className="session-control session-control-stop" onClick={stop} disabled={stopping}>
          {stopping ? 'STOPPING…' : confirmStop ? 'CONFIRM STOP' : 'STOP'}
        </button>
      )}
      {picking && <PersonaPicker session={session} onDone={() => { setPicking(false); }} />}
      {error !== null && <span className="session-control-error" role="alert">{error}</span>}
    </div>
  );
}
