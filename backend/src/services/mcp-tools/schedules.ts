/**
 * Schedules: a session reminds itself at times it chooses.
 *
 * When a schedule fires, Adjutant sends the session a message with its reason. The session gets it
 * like any other message from Adjutant: at its next stop, or right away when it is idle.
 * Each session sees and changes only its own schedules.
 */

import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { logInfo } from "../../utils/index.js";
import { cronToIntervalMs } from "../adjutant/adjutant-core.js";
import { computeNextFireAt, type CronScheduleStore } from "../adjutant/cron-schedule-store.js";
import type { StimulusEngine } from "../adjutant/stimulus-engine.js";
import { getAgentBySession } from "../mcp-server.js";

function json(data: Record<string, unknown>) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data) }] };
}

function unknownSession() {
  return { content: [{ type: "text" as const, text: "Unknown agent: session not found" }], isError: true as const };
}

export function registerScheduleTools(server: McpServer, store: CronScheduleStore, engine: StimulusEngine): void {
  /** The caller's own schedule, or an answer that says why not. */
  function ownSchedule(id: string, caller: string) {
    const schedule = store.getById(id);
    if (!schedule) return { error: json({ success: false, error: `Schedule not found: ${id}` }) };
    if (schedule.targetAgent !== caller) {
      return { error: json({ success: false, error: "Access denied: that is another session's schedule" }) };
    }
    return { schedule };
  }

  server.tool(
    "create_schedule",
    "Remind yourself on a schedule. When it fires, you get a message with the reason. Survives restarts of Adjutant.",
    {
      cron: z.string().describe('5-field cron expression, e.g. "*/15 * * * *"'),
      reason: z.string().describe("What to do when it fires"),
      maxFires: z.number().optional().describe("Stop after this many reminders (default: no limit)"),
    },
    ({ cron, reason, maxFires }, extra) => {
      const caller = extra.sessionId ? getAgentBySession(extra.sessionId) : undefined;
      if (!caller) return unknownSession();
      try {
        cronToIntervalMs(cron);
      } catch (err) {
        return json({ success: false, error: `Invalid cron expression: ${err instanceof Error ? err.message : String(err)}` });
      }

      const schedule = store.create({
        cronExpr: cron,
        reason,
        createdBy: caller,
        nextFireAt: computeNextFireAt(cron),
        targetAgent: caller,
        ...(maxFires !== undefined ? { maxFires } : {}),
      });
      engine.registerRecurringSchedule(schedule, store);
      logInfo("create_schedule: schedule created", { id: schedule.id, cron, targetAgent: caller });
      return json({ success: true, id: schedule.id, cronExpr: schedule.cronExpr, nextFireAt: schedule.nextFireAt });
    },
  );

  server.tool("list_schedules", "List your schedules.", {}, (_args, extra) => {
    const caller = extra.sessionId ? getAgentBySession(extra.sessionId) : undefined;
    if (!caller) return unknownSession();
    return json({ success: true, schedules: store.listByAgent(caller) });
  });

  server.tool(
    "cancel_schedule",
    "Delete one of your schedules.",
    { id: z.string().describe("Schedule ID") },
    ({ id }, extra) => {
      const caller = extra.sessionId ? getAgentBySession(extra.sessionId) : undefined;
      if (!caller) return unknownSession();
      const { error } = ownSchedule(id, caller);
      if (error) return error;
      store.delete(id);
      engine.cancelRecurringSchedule(id);
      return json({ success: true, id });
    },
  );

  server.tool(
    "pause_schedule",
    "Pause one of your schedules. resume_schedule starts it again.",
    { id: z.string().describe("Schedule ID") },
    ({ id }, extra) => {
      const caller = extra.sessionId ? getAgentBySession(extra.sessionId) : undefined;
      if (!caller) return unknownSession();
      const { error } = ownSchedule(id, caller);
      if (error) return error;
      store.disable(id);
      engine.cancelRecurringSchedule(id);
      return json({ success: true, id, enabled: false });
    },
  );

  server.tool(
    "resume_schedule",
    "Start a paused schedule again.",
    { id: z.string().describe("Schedule ID") },
    ({ id }, extra) => {
      const caller = extra.sessionId ? getAgentBySession(extra.sessionId) : undefined;
      if (!caller) return unknownSession();
      const { schedule, error } = ownSchedule(id, caller);
      if (error) return error;
      const nextFireAt = computeNextFireAt(schedule.cronExpr);
      store.update(id, { enabled: true, nextFireAt });
      engine.registerRecurringSchedule({ ...schedule, enabled: true, nextFireAt }, store);
      return json({ success: true, id, enabled: true, nextFireAt });
    },
  );
}
