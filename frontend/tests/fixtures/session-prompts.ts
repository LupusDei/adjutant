import type { SessionPrompt } from '../../src/types/session-prompts';

/**
 * GET /api/prompts of the sandbox (`npm run sandbox`) while a real Claude Code session in its
 * project asked for permission to run a command and then asked a question. The folder in the
 * "always" choice was shortened.
 */
export const PENDING_COMMAND: SessionPrompt = {
  id: 'aea90159-7c32-404e-9c10-588b34845821',
  sessionId: '1905c5da-f50d-45cc-ab75-07bdf682b5b3',
  agentId: 'corner-shop-1dea',
  projectId: '1e6ad940',
  projectName: 'corner-shop',
  kind: 'permission',
  toolName: 'Bash',
  toolLabel: 'Bash',
  summary: 'touch made-by-mock.txt && ls',
  description: 'Create a file and list the folder',
  questions: [],
  always: [
    { index: 0, label: 'Always allow access to /Users/me/adjutant/.sandbox/corner-shop for this session' },
    { index: 1, label: 'Accept edits from now on' },
  ],
  permissionMode: 'default',
  startedByAdjutant: false,
  status: 'pending',
  outcome: null,
  createdAt: '2026-12-16T22:59:32.700Z',
  resolvedAt: null,
};

export const PENDING_QUESTION: SessionPrompt = {
  id: 'f852cfe1-0658-4dd5-b63b-96241ae725bd',
  sessionId: '1905c5da-f50d-45cc-ab75-07bdf682b5b3',
  agentId: 'corner-shop-1dea',
  projectId: '1e6ad940',
  projectName: 'corner-shop',
  kind: 'question',
  toolName: 'AskUserQuestion',
  toolLabel: 'AskUserQuestion',
  summary: 'Which database should the shop use?',
  description: null,
  questions: [
    {
      question: 'Which database should the shop use?',
      header: 'Database',
      options: [
        { label: 'SQLite', description: 'One file, nothing to run' },
        { label: 'Postgres', description: 'A server, for more users' },
      ],
      multiSelect: false,
    },
  ],
  always: [],
  permissionMode: 'default',
  startedByAdjutant: false,
  status: 'pending',
  outcome: null,
  createdAt: '2026-12-16T22:59:46.575Z',
  resolvedAt: null,
};

/** The command prompt once it was answered at the Mac, as the WebSocket brings it. */
export const ANSWERED_ELSEWHERE: SessionPrompt = {
  ...PENDING_COMMAND,
  always: [],
  status: 'resolved',
  outcome: 'Answered elsewhere',
  resolvedAt: '2026-12-16T23:00:06.813Z',
};
