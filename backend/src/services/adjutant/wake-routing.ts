/**
 * What happens when a schedule fires: its agent gets a message with the reason. The agent's Claude
 * sessions get it through their hooks, at the next stop or right away when idle. While the agent
 * has no open session the message waits for it, like any other.
 *
 * Other wakes of the stimulus engine used to prompt the coordinator, which Adjutant no longer
 * runs, so they are dropped.
 */

import { logInfo } from "../../utils/index.js";
import type { WakeReason } from "./stimulus-engine.js";

export interface WakeDeliveryDeps {
  /** Send a direct message to an agent. */
  send: (to: string, body: string) => void;
}

export function deliverScheduledWake(reason: WakeReason, deps: WakeDeliveryDeps): void {
  if (reason.type !== "recurring" || reason.targetAgent === undefined) return;

  const id = reason.scheduleId !== undefined ? ` ${reason.scheduleId}` : "";
  const body =
    `Your schedule${id} fired: ${reason.reason ?? "no reason given"}\n` +
    "(cancel_schedule or pause_schedule stops it.)";
  deps.send(reason.targetAgent, body);
  logInfo("schedule fired", { scheduleId: reason.scheduleId, targetAgent: reason.targetAgent });
}
