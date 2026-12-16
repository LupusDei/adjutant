import type { ClaudeSession } from '../../src/types';

/**
 * GET /api/sessions of the sandbox (`npm run sandbox`), after its two pretend sessions reported
 * through the hook endpoint: raynor at work as the persona Raynor, nova waiting for a permission.
 * Only the folder was shortened.
 */
export const SANDBOX_SESSIONS: ClaudeSession[] = [
  {
    id: 'sandbox-nova',
    agentId: 'nova',
    projectId: '1b4897b1',
    projectName: 'corner-shop',
    cwd: '/Users/me/adjutant/.sandbox/corner-shop',
    title: 'Correct the price of the oat milk',
    status: 'waiting',
    startedAt: '2026-12-16T15:40:23.458Z',
    lastActivityAt: '2026-12-16T15:40:23.462Z',
    endedAt: null,
    remoteUrl: null,
    persona: null,
    startedByAdjutant: false,
    permissionMode: null,
  },
  {
    id: 'sandbox-raynor',
    agentId: 'raynor',
    projectId: '1b4897b1',
    projectName: 'corner-shop',
    cwd: '/Users/me/adjutant/.sandbox/corner-shop',
    title: 'Print the receipt after a card payment',
    status: 'working',
    startedAt: '2026-12-16T15:40:23.453Z',
    lastActivityAt: '2026-12-16T15:40:23.456Z',
    endedAt: null,
    remoteUrl: null,
    persona: { id: 'b3c2d149-a135-475f-b0bf-0bea13f7dfa4', name: 'Raynor' },
    startedByAdjutant: false,
    permissionMode: null,
  },
];
