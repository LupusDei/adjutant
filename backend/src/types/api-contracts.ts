/**
 * Shared Zod schemas for messaging, agents, projects, and proposals API contracts.
 *
 * Phase 3 of the contract testing initiative.
 *
 * @module types/api-contracts
 */

import { z } from "zod";
import { apiSuccessSchema, ApiErrorSchema } from "./cost-contracts.js";

// Re-export envelope helpers
export { apiSuccessSchema, ApiErrorSchema };

// ============================================================================
// Chat Message (message store format)
// ============================================================================

export const ChatMessageSchema = z.object({
  id: z.string(),
  agentId: z.string(),
  role: z.string(),
  body: z.string(),
  createdAt: z.string(),
  threadId: z.string().nullable().optional(),
  metadata: z.record(z.string(), z.unknown()).nullable().optional(),
  delivered: z.boolean().optional(),
});

// ============================================================================
// Messages endpoints
// ============================================================================

export const MessageListResponseDataSchema = z.object({
  items: z.array(ChatMessageSchema),
  total: z.number(),
  hasMore: z.boolean(),
});

export const UnreadCountSchema = z.object({
  agentId: z.string(),
  count: z.number(),
});

export const UnreadResponseDataSchema = z.object({
  counts: z.array(UnreadCountSchema),
});

export const ThreadSchema = z.object({
  threadId: z.string(),
  lastMessage: ChatMessageSchema.optional(),
  messageCount: z.number().optional(),
});

export const ThreadsResponseDataSchema = z.object({
  threads: z.array(z.unknown()), // Thread shape varies
});

export const SendMessageResponseDataSchema = z.object({
  messageId: z.string(),
  timestamp: z.string(),
});

export const MarkReadResponseDataSchema = z.object({
  read: z.boolean(),
});

export const BroadcastResponseDataSchema = z.object({
  sent: z.array(z.string()),
  count: z.number(),
});

// ============================================================================
// CrewMember (agents endpoint)
// ============================================================================

export const CrewMemberSchema = z.object({
  id: z.string(),
  name: z.string(),
  type: z.string(),
  project: z.string().nullable(),
  status: z.enum(["idle", "working", "blocked", "stuck", "offline"]),
  currentTask: z.string().optional(),
  branch: z.string().optional(),
  sessionId: z.string().optional(),
  lastActivity: z.string().optional(),
  worktreePath: z.string().optional(),
  progress: z.object({ completed: z.number(), total: z.number() }).optional(),
  swarmId: z.string().optional(),
  isCoordinator: z.boolean().optional(),
  cost: z.number().optional(),
  contextPercent: z.number().optional(),
});

// ============================================================================
// Projects
// ============================================================================

export const ProjectSchema = z.object({
  id: z.string(),
  name: z.string(),
  path: z.string(),
  createdAt: z.string().optional(),
});

export const ProjectHealthSchema = z.object({
  path: z.string(),
  exists: z.boolean(),
  isGit: z.boolean(),
  status: z.string(),
});

export const DiscoverResponseDataSchema = z.object({
  discovered: z.number(),
  projects: z.array(ProjectSchema),
});

// ============================================================================
// Overview (GET /api/overview)
// ============================================================================

export const AgentOverviewSchema = z.object({
  id: z.string(),
  name: z.string(),
  status: z.string(),
  project: z.string().nullable(),
  /** What the agent says it is doing, from its last `set_status`. */
  currentTask: z.string().nullable(),
  unreadCount: z.number(),
  sessionId: z.string().nullable(),
  cost: z.number().nullable(),
  contextPercent: z.number().nullable(),
  personaId: z.string().optional(),
  personaSource: z.string().optional(),
});

export const OverviewResponseDataSchema = z.object({
  projects: z.array(z.object({ id: z.string(), name: z.string(), path: z.string() })),
  agents: z.array(AgentOverviewSchema),
  unreadMessages: z.array(
    z.object({
      agentId: z.string(),
      unreadCount: z.number(),
      latestBody: z.string(),
      latestCreatedAt: z.string(),
    }),
  ),
});
export const OverviewResponseSchema = apiSuccessSchema(OverviewResponseDataSchema);

// ============================================================================
// Proposals
// ============================================================================

export const ProposalSchema = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string(),
  type: z.enum(["product", "engineering"]),
  project: z.string(),
  author: z.string(),
  status: z.enum(["pending", "accepted", "dismissed", "completed"]),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const ProposalCommentSchema = z.object({
  id: z.string(),
  proposalId: z.string(),
  author: z.string(),
  body: z.string(),
  createdAt: z.string(),
});

// ============================================================================
// Tunnel
// ============================================================================

export const TunnelStatusSchema = z.object({
  state: z.string(),
  publicUrl: z.string().optional(),
  error: z.string().optional(),
  startedHere: z.boolean(),
  devicesUrl: z.string().optional(),
});

// ============================================================================
// Composed API response schemas
// ============================================================================

// Messages
export const MessageListResponseSchema = apiSuccessSchema(MessageListResponseDataSchema);
export const SingleMessageResponseSchema = apiSuccessSchema(ChatMessageSchema);
export const UnreadResponseSchema = apiSuccessSchema(UnreadResponseDataSchema);
export const ThreadsResponseSchema = apiSuccessSchema(ThreadsResponseDataSchema);
export const SendMessageResponseSchema = apiSuccessSchema(SendMessageResponseDataSchema);
export const MarkReadResponseSchema = apiSuccessSchema(MarkReadResponseDataSchema);
export const BroadcastResponseSchema = apiSuccessSchema(BroadcastResponseDataSchema);

// Agents
export const AgentListResponseSchema = apiSuccessSchema(z.array(CrewMemberSchema));

// Projects
export const ProjectListResponseSchema = apiSuccessSchema(z.array(ProjectSchema));
export const SingleProjectResponseSchema = apiSuccessSchema(ProjectSchema);
export const DiscoverResponseSchema = apiSuccessSchema(DiscoverResponseDataSchema);
export const ProjectHealthResponseSchema = apiSuccessSchema(ProjectHealthSchema);

// Proposals
export const ProposalListResponseSchema = apiSuccessSchema(z.array(ProposalSchema));
export const SingleProposalResponseSchema = apiSuccessSchema(ProposalSchema);
export const ProposalCommentListResponseSchema = apiSuccessSchema(z.array(ProposalCommentSchema));
export const SingleProposalCommentResponseSchema = apiSuccessSchema(ProposalCommentSchema);

// Tunnel
export const TunnelStatusResponseSchema = apiSuccessSchema(TunnelStatusSchema);
