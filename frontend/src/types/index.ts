// ============================================================================
// Enums and Primitives
// ============================================================================

/** Communication priority levels for connection management. */
export type CommunicationPriority = 'real-time' | 'efficient' | 'polling-only';

/** Connection status for the communication indicator. */
export type ConnectionStatus = 'websocket' | 'sse' | 'polling' | 'reconnecting' | 'disconnected';

/** Possible statuses for a crew member. */
export type CrewMemberStatus =
  | "booting"
  | "idle"
  | "working"
  | "blocked"
  | "stuck"
  | "offline";

/** Agent types in the system. */
export type AgentType =
  | "user"
  | "agent";

// ============================================================================
// Crew Member Types
// ============================================================================

/** A crew member displayed in the stats dashboard. */
export interface CrewMember {
  /** Unique identifier (e.g., "greenplace/Toast") */
  id: string;
  /** Display name */
  name: string;
  /** Agent type for icon/styling */
  type: AgentType;
  /** Which project this agent belongs to (null for unscoped) */
  project: string | null;
  /** Current operational status */
  status: CrewMemberStatus;
  /** Current task description (if working) */
  currentTask?: string;
  /** Current git branch */
  branch?: string;
  /** Session ID for linking to session chat (swarm) */
  sessionId?: string;
  /** ISO timestamp of last activity (from session registry) */
  lastActivity?: string;
  /** Git worktree path (swarm agents working in worktrees) */
  worktreePath?: string;
  /** Task progress for this agent (completed/total of its assigned tasks) */
  progress?: { completed: number; total: number };
  /** Which swarm this agent belongs to (swarm mode) */
  swarmId?: string;
  /** Whether this agent is the merge coordinator (swarm mode) */
  isCoordinator?: boolean;
  /** Session cost in dollars (from backend CostTracker) */
  cost?: number;
  /** Estimated context window usage percentage (0-100) */
  contextPercent?: number;
  /**
   * How messages reach this agent: "claude" (a Claude Code session that reports to Adjutant
   * through the plugin's hooks, and gets them at its next stop) or "mcp" (a connection only,
   * which has to read them itself).
   */
  transport?: 'claude' | 'mcp';
  /** Whether messages are handed to the agent's session. False for an MCP-only agent. */
  injectable?: boolean;
}

// ============================================================================
// API Response Types
// ============================================================================

/** Standard API response envelope. */
export interface ApiResponse<T> {
  /** Whether the request succeeded */
  success: boolean;
  /** Response data (present if success=true) */
  data?: T;
  /** Error information (present if success=false) */
  error?: {
    code: string;
    message: string;
    details?: string;
  };
  /** Response timestamp */
  timestamp: string;
}

/** Paginated list response. */
export interface PaginatedResponse<T> {
  items: T[];
  total: number;
  hasMore: boolean;
}

// Endpoint-specific response types
export type AgentsResponse = ApiResponse<CrewMember[]>;

// ============================================================================
// Chat Message Types (SQLite-backed persistent messages)
// ============================================================================

/**
 * The stored image-attachment record returned by `POST /api/uploads` (adj-203).
 * `id` is what the composer passes to `messages.send({ attachmentIds })`.
 */
export interface UploadResult {
  id: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
}

/**
 * An image attachment hydrated onto a message (adj-203). Mirrors the subset of
 * the backend record the UI needs; the frontend never uses the server-side
 * `storagePath` — images are served via `api.uploads.url(id)` behind auth.
 */
export interface MessageAttachment {
  id: string;
  kind: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
}

/** A persistent chat message from the message store. */
export interface ChatMessage {
  id: string;
  sessionId: string | null;
  agentId: string;
  recipient: string | null;
  role: 'user' | 'agent' | 'system' | 'announcement';
  body: string;
  metadata: Record<string, unknown> | null;
  deliveryStatus: 'pending' | 'sent' | 'delivered' | 'read' | 'failed';
  eventType: string | null;
  threadId: string | null;
  /** Image attachments linked to this message (adj-203); present when any. */
  attachments?: MessageAttachment[];
  /**
   * Stable conversation id (adj-164). Every message belongs to exactly one
   * conversation; the frontend scopes 1:1 chat strictly by this field, which
   * is the root-cause fix for wrong-thread message bleed.
   */
  conversationId: string | null;
  createdAt: string;
  updatedAt: string;
}

/** A conversation (DM or channel) as returned by /api/conversations. */
export interface Conversation {
  id: string;
  kind: 'dm' | 'channel';
  title: string | null;
  archived: boolean;
  createdAt: string;
  updatedAt: string;
}

/**
 * A channel as surfaced by GET /api/channels — a `kind='channel'` conversation
 * plus a denormalized member count for list rendering (adj-164.5).
 */
export interface ChannelSummary extends Conversation {
  kind: 'channel';
  memberCount: number;
}

/** Whether a channel member is the operator or an agent. */
export type ChannelMemberKind = 'user' | 'agent';

/** A member's role within a channel. */
export type ChannelMemberRole = 'member' | 'owner';

/**
 * A channel member as surfaced by GET /api/channels/:id/members (adj-bqdte).
 * Mirrors the subset of the backend ConversationMember the roster UI consumes.
 */
export interface ChannelMember {
  memberId: string;
  memberKind: ChannelMemberKind;
  role: ChannelMemberRole;
}

/** Per-conversation unread count for the operator (adj-164.5). */
export interface ConversationUnread {
  conversationId: string;
  unreadCount: number;
}

/** Thread summary from the messages API. */
export interface ChatThread {
  threadId: string;
  messageCount: number;
  latestBody: string;
  latestCreatedAt: string;
  agentId: string;
}

/** Unread count per agent. */
export interface UnreadCount {
  agentId: string;
  count: number;
}

export type ProposalType = 'product' | 'engineering';
export type ProposalStatus = 'pending' | 'accepted' | 'dismissed' | 'completed';

export interface Proposal {
  id: string;
  author: string;
  title: string;
  description: string;
  project: string;
  type: ProposalType;
  status: ProposalStatus;
  createdAt: string;
  updatedAt: string;
  confidenceScore?: number;
  reviewRound?: number;
  autoGenerated?: boolean;
  confidenceSignals?: Record<string, number>;
  /**
   * Self-contained HTML body (adj-200). Additive to `description`, which stays
   * the required markdown source for list previews, search, and scoring. Absent
   * on legacy proposals created before public HTML pages existed.
   */
  html?: string;
  /** Whether the proposal is published to a no-API-key public page. */
  isPublic?: boolean;
  /** Unguessable public handle; present once the proposal has been published. */
  shareToken?: string;
  /** The link for others, as long as the proposal is published. */
  publicUrl?: string;
  /** ISO timestamp of the most recent publish. */
  publishedAt?: string;
}

/** Where Adjutant can be reached from elsewhere. */
/** An access key, as the list shows it: what it is for, never the key itself. */
export interface AccessKey {
  /** The start of the key's hash. */
  id: string;
  label: string | null;
  createdAt: string;
}

export interface RemoteAddresses {
  /** The public address, which only has published pages. */
  state: 'stopped' | 'starting' | 'running' | 'error';
  publicUrl?: string;
  error?: string;
  /** Only then can the public address be closed from the web app. */
  startedHere: boolean;
  /** For your own devices. Missing as long as Tailscale isn't set up. */
  devicesUrl?: string;
  /** False while Tailscale still leads straight to the web app, where nobody asks for a key. */
  devicesViaGate?: boolean;
  /** Where Tailscale should lead: the gate, which asks your other devices for an access key. */
  gatePort: number;
}

/**
 * A global/personal Artifact (adj-j7az6) — a self-contained, standalone HTML
 * page decoupled from proposals and tasks. One fleet-wide library owned by the
 * Commander; there is NO project scoping. Mirrors the backend `Artifact` shape.
 */
export interface Artifact {
  id: string;
  title: string;
  /** Optional URL/download-friendly slug (drives the download filename). */
  slug?: string;
  /** Optional summary. */
  description?: string;
  /** Self-contained HTML body (authored source; sanitized at compose time). */
  html: string;
  /** Whether this artifact is published (reachable via the public /a/:token route). */
  isPublic: boolean;
  /** Unguessable public handle; present once the artifact has been published. */
  shareToken?: string;
  /** The link for others, as long as the artifact is published. */
  publicUrl?: string;
  /** ISO timestamp of the most recent publish. */
  publishedAt?: string;
  /** Agent id or user who authored the artifact; absent if unknown. */
  createdBy?: string;
  createdAt: string;
  updatedAt: string;
}

/** What a Claude Code session is doing, as its hooks report it. */
export type ClaudeSessionStatus = 'working' | 'waiting' | 'finished' | 'ended';

/** A Claude Code session on the user's computer (GET /api/sessions). */
export interface ClaudeSession {
  id: string;
  /** The agent the session is in Adjutant: messages to this id reach it. */
  agentId: string;
  projectId: string | null;
  projectName: string | null;
  cwd: string;
  /** What the session was last asked, shortened. */
  title: string | null;
  status: ClaudeSessionStatus;
  startedAt: string;
  lastActivityAt: string;
  endedAt: string | null;
  /** Opens the session in the Claude app, while Remote Control is on for it. */
  remoteUrl: string | null;
  /** The persona the session has taken on. Its chat is the persona's. */
  persona: { id: string; name: string } | null;
  /** Whether Adjutant started it, and so can stop it. */
  startedByAdjutant: boolean;
  /** How it was started to ask permission, when Adjutant started it. */
  permissionMode: SessionPermissionMode | null;
}

/** How a session asks before Claude acts: ask me, Claude decides most (auto), or never (bypass). */
export type SessionPermissionMode = 'ask' | 'auto' | 'bypass';

/** GET /api/sessions/start-options: what the start sheet offers. */
export interface SessionStartOptions {
  /** Whether sessions can be started now, and if not, why not. */
  claude: { ready: boolean; problem: string | null };
  personas: {
    id: string;
    name: string;
    description: string;
    /** The name it goes by in Adjutant; null until it was first used. */
    agentId: string | null;
    /** The open session that has it now. */
    sessionId: string | null;
    /** Its newest conversation in each project it was started in. */
    lastConversations: { projectId: string; sessionId: string; at: string }[];
  }[];
}

// ============================================================================
// Project Types
// ============================================================================

/** A registered project in the system. */
export interface ProjectInfo {
  id: string;
  name: string;
  path: string;
  gitRemote?: string;
  sessions: string[];
  createdAt: string;
}

/** Health check result for a project. */
export interface ProjectHealth {
  projectId: string;
  pathExists: boolean;
  hasGit: boolean;
  gitRemote?: string;
  status: 'healthy' | 'degraded' | 'stale';
}

/**
 * Per-project proposal style guide (adj-201) — v1 is brand color only.
 * Both colors are `null` when no guide is set (a valid, non-error state).
 * Mirrors the backend `GET /api/projects/:id/style-guide` response shape.
 */
export interface ProjectStyleGuide {
  brandColorPrimary: string | null;
  brandColorSecondary: string | null;
}

/** Body for `PUT /api/projects/:id/style-guide`. Empty `primary` clears the guide. */
export interface SetProjectStyleGuideInput {
  primary: string;
  secondary: string | null;
}

// ============================================================================
// Persona Types
// ============================================================================

/** The 12 personality trait dimensions. */
export const PersonaTrait = {
  ARCHITECTURE_FOCUS: 'architecture_focus',
  PRODUCT_DESIGN: 'product_design',
  UIUX_FOCUS: 'uiux_focus',
  QA_SCALABILITY: 'qa_scalability',
  QA_CORRECTNESS: 'qa_correctness',
  TESTING_UNIT: 'testing_unit',
  TESTING_ACCEPTANCE: 'testing_acceptance',
  MODULAR_ARCHITECTURE: 'modular_architecture',
  BUSINESS_OBJECTIVES: 'business_objectives',
  TECHNICAL_DEPTH: 'technical_depth',
  CODE_REVIEW: 'code_review',
  DOCUMENTATION: 'documentation',
} as const;

export type PersonaTraitKey = (typeof PersonaTrait)[keyof typeof PersonaTrait];

/** All trait keys as an array for iteration. */
export const PERSONA_TRAIT_KEYS: readonly PersonaTraitKey[] = Object.values(PersonaTrait);

/** Trait values object mapping each trait key to its point allocation (0-20). */
export type TraitValues = Record<PersonaTraitKey, number>;

/** Maximum points per trait. */
export const TRAIT_MAX = 20;

/** Total point budget across all traits. */
export const POINT_BUDGET = 100;

/** A persona entity as returned by the API. */
export interface Persona {
  id: string;
  name: string;
  description: string;
  traits: TraitValues;
  createdAt: string;
  updatedAt: string;
}

/** Input for creating a new persona. */
export interface CreatePersonaInput {
  name: string;
  description?: string;
  traits: TraitValues;
}

/** Input for updating an existing persona. */
export interface UpdatePersonaInput {
  name?: string;
  description?: string;
  traits?: TraitValues;
}

/** Callsign setting from the API. */
export interface CallsignSetting {
  name: string;
  enabled: boolean;
}

/** Callsign list response shape. */
export interface CallsignListResponse {
  callsigns: CallsignSetting[];
  masterEnabled: boolean;
}

/** Trait grouping for UI display. */
export interface TraitGroup {
  key: string;
  label: string;
  traits: PersonaTraitKey[];
}

/** Trait display metadata for rendering sliders. */
export interface TraitDisplayInfo {
  key: PersonaTraitKey;
  label: string;
  description: string;
  group: string;
}

/** The 4 cognitive trait groups per designer specs. */
export const TRAIT_GROUPS: readonly TraitGroup[] = [
  {
    key: 'engineering',
    label: 'ENGINEERING',
    traits: [PersonaTrait.ARCHITECTURE_FOCUS, PersonaTrait.MODULAR_ARCHITECTURE, PersonaTrait.TECHNICAL_DEPTH],
  },
  {
    key: 'quality',
    label: 'QUALITY',
    traits: [PersonaTrait.QA_CORRECTNESS, PersonaTrait.QA_SCALABILITY, PersonaTrait.TESTING_UNIT, PersonaTrait.TESTING_ACCEPTANCE],
  },
  {
    key: 'product',
    label: 'PRODUCT',
    traits: [PersonaTrait.PRODUCT_DESIGN, PersonaTrait.UIUX_FOCUS, PersonaTrait.BUSINESS_OBJECTIVES],
  },
  {
    key: 'craft',
    label: 'CRAFT',
    traits: [PersonaTrait.CODE_REVIEW, PersonaTrait.DOCUMENTATION],
  },
] as const;

/** Display label mapping per designer recommendations (adj-b93s). */
export const TRAIT_DISPLAY: Record<PersonaTraitKey, TraitDisplayInfo> = {
  [PersonaTrait.ARCHITECTURE_FOCUS]: {
    key: PersonaTrait.ARCHITECTURE_FOCUS,
    label: 'SYSTEM DESIGN',
    description: 'System design, dependency management, clean abstractions',
    group: 'engineering',
  },
  [PersonaTrait.MODULAR_ARCHITECTURE]: {
    key: PersonaTrait.MODULAR_ARCHITECTURE,
    label: 'MODULARITY',
    description: 'Separation of concerns, clean interfaces, composability',
    group: 'engineering',
  },
  [PersonaTrait.TECHNICAL_DEPTH]: {
    key: PersonaTrait.TECHNICAL_DEPTH,
    label: 'DEEP TECH',
    description: 'Low-level knowledge, performance optimization, algorithms',
    group: 'engineering',
  },
  [PersonaTrait.QA_CORRECTNESS]: {
    key: PersonaTrait.QA_CORRECTNESS,
    label: 'CORRECTNESS',
    description: 'Functional correctness, edge cases, does everything work',
    group: 'quality',
  },
  [PersonaTrait.QA_SCALABILITY]: {
    key: PersonaTrait.QA_SCALABILITY,
    label: 'SCALE TESTING',
    description: 'Performance testing, load handling, scaling concerns',
    group: 'quality',
  },
  [PersonaTrait.TESTING_UNIT]: {
    key: PersonaTrait.TESTING_UNIT,
    label: 'UNIT TESTS',
    description: 'Unit test rigor, TDD discipline, mock strategies',
    group: 'quality',
  },
  [PersonaTrait.TESTING_ACCEPTANCE]: {
    key: PersonaTrait.TESTING_ACCEPTANCE,
    label: 'E2E TESTS',
    description: 'Integration/E2E test coverage, acceptance criteria',
    group: 'quality',
  },
  [PersonaTrait.PRODUCT_DESIGN]: {
    key: PersonaTrait.PRODUCT_DESIGN,
    label: 'PRODUCT DESIGN',
    description: 'Product thinking, user needs, feature completeness',
    group: 'product',
  },
  [PersonaTrait.UIUX_FOCUS]: {
    key: PersonaTrait.UIUX_FOCUS,
    label: 'UI/UX FOCUS',
    description: 'Visual design, interaction patterns, accessibility',
    group: 'product',
  },
  [PersonaTrait.BUSINESS_OBJECTIVES]: {
    key: PersonaTrait.BUSINESS_OBJECTIVES,
    label: 'BIZ VALUE',
    description: 'Business value alignment, ROI thinking, prioritization',
    group: 'product',
  },
  [PersonaTrait.CODE_REVIEW]: {
    key: PersonaTrait.CODE_REVIEW,
    label: 'CODE REVIEW',
    description: 'Review thoroughness, attention to detail, mentoring',
    group: 'craft',
  },
  [PersonaTrait.DOCUMENTATION]: {
    key: PersonaTrait.DOCUMENTATION,
    label: 'DOCUMENTATION',
    description: 'Code comments, README, API docs, inline documentation',
    group: 'craft',
  },
};

/** Compute the sum of all trait values. */
export function sumTraits(traits: TraitValues): number {
  return PERSONA_TRAIT_KEYS.reduce((sum, key) => sum + traits[key], 0);
}

/** Create a zeroed-out trait values object. */
export function emptyTraits(): TraitValues {
  const traits = {} as Record<string, number>;
  for (const key of PERSONA_TRAIT_KEYS) {
    traits[key] = 0;
  }
  return traits as TraitValues;
}

export * from './tasks';
