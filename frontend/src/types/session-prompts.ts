/**
 * What a Claude Code session asks the user: permission to use a tool, or a question with options.
 * The server's `SessionPrompt` (backend/src/services/session-prompt-service.ts), from
 * GET /api/prompts and the `session_prompt` WebSocket message.
 */

export type SessionPromptKind = 'permission' | 'question';
/** pending: waits for an answer. answered: answered in Adjutant. resolved: settled elsewhere. */
export type SessionPromptStatus = 'pending' | 'answered' | 'resolved';

export interface SessionPromptOption {
  label: string;
  description: string | null;
}

export interface SessionPromptQuestion {
  question: string;
  header: string | null;
  options: SessionPromptOption[];
  multiSelect: boolean;
}

/** An "always" choice that Claude Code suggested, such as an allow rule. */
export interface SessionPromptChoice {
  index: number;
  label: string;
}

export interface SessionPrompt {
  id: string;
  sessionId: string;
  /** The agent the session is in Adjutant. */
  agentId: string;
  projectId: string | null;
  projectName: string | null;
  kind: SessionPromptKind;
  toolName: string;
  /** "Bash", or "github: get_issue" for a tool of an MCP server. */
  toolLabel: string;
  /** What the call would do, shortened and without secrets: the command, the file, the URL. */
  summary: string;
  /** What Claude says the call is for. */
  description: string | null;
  questions: SessionPromptQuestion[];
  always: SessionPromptChoice[];
  permissionMode: string | null;
  /** Whether Adjutant started the session, so nobody sits at its terminal. */
  startedByAdjutant: boolean;
  status: SessionPromptStatus;
  /** How it was settled, in words. */
  outcome: string | null;
  createdAt: string;
  resolvedAt: string | null;
}

/** An answer, as POST /api/prompts/:id/answer takes it. */
export type SessionPromptAnswer =
  | { choice: 'allow' }
  | { choice: 'deny'; message?: string }
  | { choice: 'always'; index: number }
  /** Question text → the chosen label, the labels of a multi-select question, or a text of one's own. */
  | { choice: 'answer'; answers: Record<string, string | string[]> };
