/** The `session_prompts` table. Only `session-prompt-service.ts` writes to it. */

import type Database from "better-sqlite3";

export type SessionPromptKind = "permission" | "question";
export type SessionPromptStatus = "pending" | "answered" | "resolved";

export interface SessionPromptRecord {
  id: string;
  /** Claude Code's session id. */
  sessionId: string;
  agentId: string;
  projectId: string | null;
  kind: SessionPromptKind;
  toolName: string;
  /** What the session wants to do, short and with secrets blanked out. */
  summary: string;
  /** What Claude says the call is for, when it says so. */
  description: string | null;
  /** A hash of the tool's input, to recognize the call when the session reports it ran. */
  inputKey: string;
  /** The AskUserQuestion input as JSON, which the answer echoes. */
  questionInput: string | null;
  /** The "always allow" suggestions of Claude Code, as JSON, until the prompt is settled. */
  suggestions: string | null;
  permissionMode: string | null;
  startedByAdjutant: boolean;
  status: SessionPromptStatus;
  /** How it was settled, in words for the user. */
  outcome: string | null;
  /** The hook output for an answer the hook hasn't picked up yet, as JSON. */
  decision: string | null;
  createdAt: string;
  resolvedAt: string | null;
}

interface Row {
  id: string;
  session_id: string;
  agent_id: string;
  project_id: string | null;
  kind: SessionPromptKind;
  tool_name: string;
  summary: string;
  description: string | null;
  input_key: string;
  question_input: string | null;
  suggestions: string | null;
  permission_mode: string | null;
  started_by_adjutant: number;
  status: SessionPromptStatus;
  outcome: string | null;
  decision: string | null;
  created_at: string;
  resolved_at: string | null;
}

function toRecord(row: Row): SessionPromptRecord {
  return {
    id: row.id,
    sessionId: row.session_id,
    agentId: row.agent_id,
    projectId: row.project_id,
    kind: row.kind,
    toolName: row.tool_name,
    summary: row.summary,
    description: row.description,
    inputKey: row.input_key,
    questionInput: row.question_input,
    suggestions: row.suggestions,
    permissionMode: row.permission_mode,
    startedByAdjutant: row.started_by_adjutant === 1,
    status: row.status,
    outcome: row.outcome,
    decision: row.decision,
    createdAt: row.created_at,
    resolvedAt: row.resolved_at,
  };
}

export interface SessionPromptStore {
  get(id: string): SessionPromptRecord | undefined;
  /** Prompts that wait for an answer, oldest first. */
  listPending(): SessionPromptRecord[];
  /** Prompts of one session that wait for an answer, oldest first. */
  listPendingFor(sessionId: string): SessionPromptRecord[];
  save(record: SessionPromptRecord): void;
  /** Delete settled prompts created before `before`. Returns how many. */
  pruneBefore(before: string): number;
}

export function createSessionPromptStore(db: Database.Database): SessionPromptStore {
  const getStmt = db.prepare<[string], Row>("SELECT * FROM session_prompts WHERE id = ?");
  const pendingStmt = db.prepare<[], Row>(
    "SELECT * FROM session_prompts WHERE status = 'pending' ORDER BY created_at, rowid",
  );
  const pendingForStmt = db.prepare<[string], Row>(
    "SELECT * FROM session_prompts WHERE status = 'pending' AND session_id = ? ORDER BY created_at, rowid",
  );
  const pruneStmt = db.prepare<[string]>(
    "DELETE FROM session_prompts WHERE status != 'pending' AND created_at < ?",
  );
  const saveStmt = db.prepare(`
    INSERT INTO session_prompts (id, session_id, agent_id, project_id, kind, tool_name, summary,
      description, input_key, question_input, suggestions, permission_mode, started_by_adjutant,
      status, outcome, decision, created_at, resolved_at)
    VALUES (@id, @sessionId, @agentId, @projectId, @kind, @toolName, @summary, @description,
      @inputKey, @questionInput, @suggestions, @permissionMode, @startedByAdjutant, @status,
      @outcome, @decision, @createdAt, @resolvedAt)
    ON CONFLICT(id) DO UPDATE SET agent_id = @agentId, project_id = @projectId,
      suggestions = @suggestions, status = @status, outcome = @outcome, decision = @decision,
      resolved_at = @resolvedAt
  `);

  return {
    get: (id) => {
      const row = getStmt.get(id);
      return row ? toRecord(row) : undefined;
    },
    listPending: () => pendingStmt.all().map(toRecord),
    listPendingFor: (sessionId) => pendingForStmt.all(sessionId).map(toRecord),
    save: (record) => {
      saveStmt.run({ ...record, startedByAdjutant: record.startedByAdjutant ? 1 : 0 });
    },
    pruneBefore: (before) => pruneStmt.run(before).changes,
  };
}
