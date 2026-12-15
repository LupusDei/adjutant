import { z } from "zod";

export const EventType = z.enum([
  "status_change",
  "progress_report",
  "announcement",
  "message_sent",
  "task_created",
  "task_updated",
  "task_completed",
  "task_deleted",
  "coordinator_action",
  "auto_develop_enabled",
  "auto_develop_disabled",
  "auto_develop_phase_changed",
  "proposal_completed",
  "ideate_research_complete",
  "persona_created",
  "deploy_status",
]);
export type EventType = z.infer<typeof EventType>;

export interface TimelineEvent {
  id: string;
  eventType: EventType;
  agentId: string;
  action: string;
  detail: Record<string, unknown> | null;
  /** Task this event is about, when it is about one. */
  taskId: string | null;
  messageId: string | null;
  createdAt: string;
}

/** Raw row from SQLite */
export interface EventRow {
  id: string;
  event_type: string;
  agent_id: string;
  action: string;
  detail: string | null;
  task_id: string | null;
  message_id: string | null;
  created_at: string;
}

export const TimelineQuerySchema = z.object({
  agentId: z.string().optional(),
  eventType: EventType.optional(),
  taskId: z.string().optional(),
  before: z.string().optional(),
  after: z.string().optional(),
  limit: z.coerce.number().min(1).max(200).optional().default(50),
});
export type TimelineQuery = z.infer<typeof TimelineQuerySchema>;
