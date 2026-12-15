/**
 * EventBus service for Adjutant.
 *
 * In-process pub/sub using Node.js EventEmitter.
 * Services emit domain events, and consumers (SSE, WebSocket) subscribe to them.
 *
 * Event naming convention: "domain:action" (e.g., "task:updated", "agent:status_changed")
 */

import { EventEmitter } from "events";
import { logInfo } from "../utils/index.js";

// ============================================================================
// Event Types
// ============================================================================

/**
 * Snapshot of a task as carried by every `task:*` event. `id` is the task id, which
 * is also what consumers such as the signal aggregator deduplicate on.
 */
export interface TaskEvent {
  /** Task id, e.g. `T-12`. */
  id: string;
  projectId: string;
  parentId: string | null;
  title: string;
  status: string;
  priority: string;
  assignee: string | null;
  /** Who made the change: `user` for the operator, otherwise an agent id. */
  actor: string;
  /** When the change happened (ISO-8601). */
  at: string;
}

export interface TaskUpdatedEvent extends TaskEvent {
  previousStatus: string;
  previousAssignee: string | null;
}

/** Emitted when a task gains an assignee — at creation or on reassignment. */
export interface TaskAssignedEvent extends TaskEvent {
  assignee: string;
}

export interface TaskDeletedEvent {
  id: string;
  projectId: string;
  title: string;
  actor: string;
  at: string;
  /** The task itself followed by any subtasks removed with it. */
  deletedIds: string[];
}

export interface AgentStatusEvent {
  agent: string;
  status: string;
  activity?: string | undefined;
  /** Canonical agent identifier (same as `agent`; preferred in new code) */
  agentId?: string | undefined;
  /** Task the agent is currently working on */
  taskId?: string | undefined;
  /** Current task description (same as `activity`; preferred in new code) */
  task?: string | undefined;
}

export interface StreamStatusEvent {
  streamId: string;
  agent: string;
  state: "started" | "token" | "completed" | "cancelled" | "error";
}

export interface McpAgentConnectedEvent {
  agentId: string;
  sessionId: string;
}

export interface McpAgentDisconnectedEvent {
  agentId: string;
  sessionId: string;
}

export interface CorrectionDetectedEvent {
  messageId: string;
  from: string;
  pattern: string;  // which regex pattern matched
  body: string;     // the message body
}

export interface LearningCreatedEvent {
  learningId: number;
  category: string;
  topic: string;
  sourceType: string;
}

export interface BuildFailedEvent {
  agentId: string;
  exitCode: number;
  errorOutput: string;
  streamId: string;
}

export interface BuildPassedEvent {
  agentId: string;
  streamId: string;
}

export interface MergeCompletedEvent {
  branch: string;
  taskId: string;
}

export interface MergeConflictEvent {
  branch: string;
  conflictFiles: string[];
}

export interface CoordinatorActionEvent {
  behavior: string;
  action: string;
  target: string | null;
  reason: string | null;
}

export interface SpawnFailedEvent {
  agentId: string;
  reason: "no_mcp_connect" | "spawn_timeout";
  tmuxSession?: string;
}

export interface AutoDevelopEnabledEvent {
  projectId: string;
  projectName: string;
  visionContext?: string;
  /** When true, loop should resume from pause rather than starting fresh */
  resumeFromPause?: boolean;
}

export interface AutoDevelopDisabledEvent {
  projectId: string;
  projectName: string;
}

export interface ProposalScoredEvent {
  proposalId: string;
  projectId: string;
  score: number;
  classification: "accept" | "refine" | "escalate" | "dismiss";
  reviewRound: number;
}

export interface ProposalCompletedEvent {
  proposalId: string;
  projectId: string;
}

export interface AutoDevelopPhaseChangedEvent {
  projectId: string;
  cycleId: string;
  previousPhase: string;
  newPhase: string;
}

export interface AutoDevelopEscalatedEvent {
  projectId: string;
  reason: string;
  proposalIds: string[];
}

export interface IdeateResearchCompleteEvent {
  projectId: string;
  cycleId: string;
  /** Summary of research findings */
  findings: string;
  /** Number of research angles explored */
  anglesExplored: number;
}

export interface PersonaCreatedEvent {
  personaId: string;
  personaName: string;
  callsign: string;
  source: "hand-crafted" | "self-generated";
}

/**
 * Map of event names to their payload types.
 */
export interface EventMap {
  "task:created": TaskEvent;
  "task:updated": TaskUpdatedEvent;
  /** Fires alongside `task:updated` when a task reaches `done`. */
  "task:completed": TaskEvent;
  "task:assigned": TaskAssignedEvent;
  "task:deleted": TaskDeletedEvent;
  "agent:status_changed": AgentStatusEvent;
  "stream:status": StreamStatusEvent;
  "session:cost": Record<string, unknown>;
  "session:cost_alert": Record<string, unknown>;
  "session:permission": Record<string, unknown>;
  "stream:output": Record<string, unknown>;
  "mcp:agent_connected": McpAgentConnectedEvent;
  "mcp:agent_disconnected": McpAgentDisconnectedEvent;
  "correction:detected": CorrectionDetectedEvent;
  "learning:created": LearningCreatedEvent;
  "build:failed": BuildFailedEvent;
  "build:passed": BuildPassedEvent;
  "merge:completed": MergeCompletedEvent;
  "merge:conflict": MergeConflictEvent;
  "coordinator:action": CoordinatorActionEvent;
  "agent:spawn_failed": SpawnFailedEvent;
  "project:auto_develop_enabled": AutoDevelopEnabledEvent;
  "project:auto_develop_disabled": AutoDevelopDisabledEvent;
  "proposal:scored": ProposalScoredEvent;
  "proposal:completed": ProposalCompletedEvent;
  "auto_develop:phase_changed": AutoDevelopPhaseChangedEvent;
  "auto_develop:escalated": AutoDevelopEscalatedEvent;
  "ideate:research_complete": IdeateResearchCompleteEvent;
  "persona:created": PersonaCreatedEvent;
}

export type EventName = keyof EventMap;

// ============================================================================
// EventBus Class
// ============================================================================

class EventBus {
  private emitter = new EventEmitter();
  private seq = 0;

  constructor() {
    // Allow many listeners (SSE clients, WS handlers, etc.)
    this.emitter.setMaxListeners(100);
  }

  /**
   * Emit a typed event.
   */
  emit<K extends EventName>(event: K, data: EventMap[K]): void {
    this.seq++;
    this.emitter.emit(event, data, this.seq);
    this.emitter.emit("*", event, data, this.seq);
  }

  /**
   * Subscribe to a specific event type.
   * Callback receives (data, seq).
   */
  on<K extends EventName>(event: K, handler: (data: EventMap[K], seq: number) => void): void {
    this.emitter.on(event, handler);
  }

  /**
   * Subscribe to ALL events (wildcard).
   * Callback receives (eventName, data, seq).
   */
  onAny(handler: (event: EventName, data: unknown, seq: number) => void): void {
    this.emitter.on("*", handler);
  }

  /**
   * Unsubscribe a handler from a specific event.
   */
  off<K extends EventName>(event: K, handler: (data: EventMap[K], seq: number) => void): void {
    this.emitter.off(event, handler);
  }

  /**
   * Unsubscribe a wildcard handler.
   */
  offAny(handler: (event: EventName, data: unknown, seq: number) => void): void {
    this.emitter.off("*", handler);
  }

  /**
   * Get the current sequence number.
   */
  getSeq(): number {
    return this.seq;
  }

  /**
   * Get listener counts for diagnostics.
   */
  listenerCounts(): Record<string, number> {
    const counts: Record<string, number> = {};
    counts["*"] = this.emitter.listenerCount("*");
    const events: EventName[] = [
      "task:created", "task:updated", "task:completed", "task:assigned", "task:deleted",
      "agent:status_changed", "stream:status",
      "correction:detected", "learning:created",
      "build:failed", "build:passed", "merge:completed", "merge:conflict", "coordinator:action",
      "agent:spawn_failed",
      "project:auto_develop_enabled", "project:auto_develop_disabled",
      "proposal:scored", "proposal:completed",
      "auto_develop:phase_changed", "auto_develop:escalated",
      "ideate:research_complete",
      "persona:created",
    ];
    for (const e of events) {
      const count = this.emitter.listenerCount(e);
      if (count > 0) counts[e] = count;
    }
    return counts;
  }
}

// ============================================================================
// Singleton
// ============================================================================

let instance: EventBus | null = null;

/**
 * Get the global EventBus singleton.
 */
export function getEventBus(): EventBus {
  if (!instance) {
    instance = new EventBus();
    logInfo("EventBus initialized");
  }
  return instance;
}

/**
 * Reset the EventBus singleton (for testing).
 */
export function resetEventBus(): void {
  instance = null;
}
