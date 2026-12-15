/**
 * Tells an agent when someone gives it a task.
 *
 * The message goes out as an ordinary direct message from whoever made the assignment,
 * so it reaches a live session immediately and waits in the DM otherwise.
 */

import { deliverDirectMessage } from "./direct-message-delivery.js";
import { getEventBus, type TaskAssignedEvent } from "./event-bus.js";
import type { MessageStore } from "./message-store.js";
import { OPERATOR_ACTOR } from "./task-service.js";
import { logInfo } from "../utils/index.js";

function assignmentMessage({ id, title, assignee }: TaskAssignedEvent): string {
  if (assignee === OPERATOR_ACTOR) return `I've assigned you ${id}: ${title}`;
  return (
    `You've been assigned ${id}: ${title}. Finish what you're working on, then start it. ` +
    "Read it with get_task, set it to in_progress with update_task when you begin, and call complete_task when it's done."
  );
}

/** Subscribe to `task:assigned` and message the new assignee. */
export function initTaskAssignNotification(store: Pick<MessageStore, "insertMessage" | "markDelivered">): void {
  getEventBus().on("task:assigned", (event) => {
    // Nobody needs telling about a task they took themselves, or one that's finished.
    if (event.assignee === event.actor || event.status === "done") return;

    deliverDirectMessage(
      { store },
      {
        from: event.actor,
        to: event.assignee,
        role: event.actor === OPERATOR_ACTOR ? "user" : "agent",
        body: assignmentMessage(event),
      },
    );
  });

  logInfo("Task assignment notification service initialized");
}
