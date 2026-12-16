import { useClaudeSessions } from '../../hooks/useClaudeSessions';
import type { ClaudeSession, ClaudeSessionStatus } from '../../types';
import { formatAge } from '../tasks/task-format';
import { SessionPrompts } from './SessionPrompts';
import { SessionControls } from './SessionControls';
import { StartSession } from './StartSession';
import './SessionsView.css';

const STATUS_LABELS: Record<ClaudeSessionStatus, string> = {
  working: 'WORKING',
  waiting: 'WAITING FOR YOU',
  finished: 'FINISHED',
  ended: 'ENDED',
};

export interface SessionsViewProps {
  /** Whether the tab is shown. The list is only loaded and kept up to date while it is. */
  isActive?: boolean;
  /** Opens the chat with the agent a session is. */
  onOpenChat?: (agentId: string) => void;
  /** The time "last activity" is counted from. */
  now?: number;
}

function folderName(path: string): string {
  return path.split('/').filter(Boolean).pop() ?? path;
}

function SessionRow({ session, now, onOpenChat }: { session: ClaudeSession; now: number | undefined; onOpenChat: ((agentId: string) => void) | undefined }) {
  return (
    <li className={`session-row session-${session.status}`}>
      <button type="button" className="session-open" onClick={() => onOpenChat?.(session.agentId)}>
        <span className="session-status">
          <span className="session-dot" aria-hidden="true" />
          {STATUS_LABELS[session.status]}
        </span>
        <span className="session-agent">{session.agentId}</span>
        <span className="session-project" title={session.cwd}>{session.projectName ?? folderName(session.cwd)}</span>
        <span className="session-title">{session.title ?? 'No prompt yet'}</span>
        <span className="session-activity" title={session.lastActivityAt}>{formatAge(session.lastActivityAt, now)}</span>
      </button>
      {session.remoteUrl !== null && (
        <a className="session-remote" href={session.remoteUrl} target="_blank" rel="noopener noreferrer">
          OPEN IN CLAUDE
        </a>
      )}
      <SessionControls session={session} />
    </li>
  );
}

/**
 * The Claude Code sessions that report to Adjutant through the plugin's hooks, open ones first.
 * Sessions are started in the Claude apps or here; choosing one opens the chat with it, and what
 * is written there reaches the session when it next stops.
 */
export function SessionsView({ isActive = true, onOpenChat, now }: SessionsViewProps) {
  const { sessions, loading, error } = useClaudeSessions(isActive);
  const open = sessions.filter((session) => session.status !== 'ended');
  const ended = sessions.filter((session) => session.status === 'ended');

  return (
    <section className="sessions-view">
      <header className="sessions-header">
        <h2 className="sessions-heading crt-glow">SESSIONS</h2>
        <span className="sessions-sync">{loading ? 'SYNCING...' : error ? 'OFFLINE' : 'LIVE'}</span>
        <StartSession />
      </header>

      {error !== null && <div className="sessions-error" role="alert">COMM ERROR: {error}</div>}

      <SessionPrompts onOpenChat={onOpenChat} now={now} />

      {!loading && sessions.length === 0 && error === null && (
        <p className="sessions-empty">
          No sessions yet. Start one here, or start Claude Code with the Adjutant plugin in one of your projects, and it shows up here.
        </p>
      )}

      {open.length > 0 && (
        <ul className="sessions-list" aria-label="Open sessions">
          {open.map((session) => (
            <SessionRow key={session.id} session={session} now={now} onOpenChat={onOpenChat} />
          ))}
        </ul>
      )}

      {ended.length > 0 && (
        <>
          <h3 className="sessions-subheading">ENDED TODAY</h3>
          <ul className="sessions-list" aria-label="Ended sessions">
            {ended.map((session) => (
              <SessionRow key={session.id} session={session} now={now} onOpenChat={onOpenChat} />
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
