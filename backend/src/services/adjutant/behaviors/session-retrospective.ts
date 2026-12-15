import type { AdjutantBehavior, BehaviorEvent } from "../behavior-registry.js";
import type { AdjutantState, AgentProfile } from "../state-store.js";
import type { CommunicationManager } from "../communication.js";
import type { Correction, MemoryStore, NewRetrospective } from "../memory-store.js";
import type { TaskService } from "../../task-service.js";

interface SessionMetrics {
  tasksCompleted: number;
  correctionsReceived: number;
  agentsUsed: number;
  totalAgents: number;
  staleAgents: number;
  corrections: Correction[];
}

/**
 * Gather session metrics from the state, memory, and task stores.
 *
 * Only counts tasks completed since the given cutoff (last retro or start of today),
 * so the metrics never inflate with all-time data.
 */
function gatherMetrics(
  state: AdjutantState,
  memoryStore: MemoryStore,
  taskService: Pick<TaskService, "listTasks">,
  sinceCutoff: string,
): SessionMetrics {
  const today = new Date().toISOString().split("T")[0]!;

  // A task with subtasks is represented by them, so finished work is counted once.
  const tasksCompleted = taskService.listTasks({ status: "done" }).filter(
    (t) => t.subtaskCount === 0 && t.completedAt !== null && t.completedAt >= sinceCutoff,
  ).length;

  // Corrections received: unresolved corrections
  const corrections = memoryStore.getUnresolvedCorrections();
  const correctionsReceived = corrections.length;

  // Agents: all profiles and active today
  const profiles = state.getAllAgentProfiles();
  const totalAgents = profiles.length;
  const activeProfiles = profiles.filter((p: AgentProfile) => {
    if (!p.lastActivity) return false;
    return p.lastActivity.startsWith(today);
  });
  const agentsUsed = activeProfiles.length;
  const staleAgents = totalAgents - agentsUsed;

  return { tasksCompleted, correctionsReceived, agentsUsed, totalAgents, staleAgents, corrections };
}

/**
 * Generate "went well" analysis from metrics.
 */
function generateWentWell(metrics: SessionMetrics): string[] {
  const items: string[] = [];

  if (metrics.tasksCompleted > 0) {
    items.push(`Completed ${metrics.tasksCompleted} task${metrics.tasksCompleted === 1 ? "" : "s"}`);
  }

  if (metrics.correctionsReceived === 0) {
    items.push("Zero corrections received");
  }

  if (metrics.agentsUsed > 0 && metrics.staleAgents === 0) {
    items.push(`All ${metrics.agentsUsed} agent${metrics.agentsUsed === 1 ? "" : "s"} active today`);
  } else if (metrics.agentsUsed > 0) {
    items.push(`${metrics.agentsUsed} agent${metrics.agentsUsed === 1 ? "" : "s"} active today`);
  }

  return items;
}

/**
 * Generate "went wrong" analysis from metrics.
 */
function generateWentWrong(metrics: SessionMetrics): string[] {
  const items: string[] = [];

  if (metrics.correctionsReceived > 0) {
    items.push(`${metrics.correctionsReceived} correction${metrics.correctionsReceived === 1 ? "" : "s"} received`);
  }

  if (metrics.staleAgents > 0) {
    items.push(`${metrics.staleAgents} agent${metrics.staleAgents === 1 ? "" : "s"} went stale or inactive`);
  }

  return items;
}

/**
 * Generate action items from went_wrong analysis and unresolved corrections.
 */
function generateActionItems(
  wentWrong: string[],
  corrections: Correction[],
): string[] {
  const items: string[] = [];

  // Derive action items from each went_wrong item
  for (const issue of wentWrong) {
    if (issue.toLowerCase().includes("correction")) {
      items.push("Review and resolve pending corrections");
    } else if (issue.toLowerCase().includes("stale") || issue.toLowerCase().includes("inactive")) {
      items.push("Check on stale agents and reassign their work if needed");
    }
  }

  // Add specific action items for high-recurrence corrections
  for (const correction of corrections) {
    if (correction.recurrenceCount >= 2) {
      items.push(`Address recurring correction: "${correction.description}" (occurred ${correction.recurrenceCount} times)`);
    }
  }

  return items;
}

/**
 * Format the retrospective as a markdown summary.
 */
function formatRetroMarkdown(
  date: string,
  metrics: SessionMetrics,
  wentWell: string[],
  wentWrong: string[],
  actionItems: string[],
): string {
  const lines: string[] = [];

  lines.push(`## Daily Retrospective - ${date}`);
  lines.push("");
  lines.push("### Metrics");
  lines.push(`- Tasks completed: ${metrics.tasksCompleted}`);
  lines.push(`- Corrections: ${metrics.correctionsReceived}`);
  lines.push(`- Agents active: ${metrics.agentsUsed}`);

  if (wentWell.length > 0) {
    lines.push("");
    lines.push("### Went Well");
    for (const item of wentWell) {
      lines.push(`- ${item}`);
    }
  }

  if (wentWrong.length > 0) {
    lines.push("");
    lines.push("### Went Wrong");
    for (const item of wentWrong) {
      lines.push(`- ${item}`);
    }
  }

  if (actionItems.length > 0) {
    lines.push("");
    lines.push("### Action Items");
    for (const item of actionItems) {
      lines.push(`- [ ] ${item}`);
    }
  }

  return lines.join("\n");
}

/**
 * Create a session-retrospective behavior that generates daily retrospectives.
 *
 * This behavior:
 * - Runs daily at 11 PM (schedule-only, no event triggers)
 * - Gathers session metrics from the state, memory, and task stores
 * - Generates went_well, went_wrong, action_items analysis
 * - Persists the retrospective via memoryStore.insertRetrospective()
 * - Sends formatted markdown summary to user
 * - Logs decisions for traceability
 */
export function createSessionRetrospective(
  memoryStore: MemoryStore,
  taskService: Pick<TaskService, "listTasks">,
): AdjutantBehavior {
  return {
    name: "session-retrospective",
    triggers: [],
    schedule: "0 23 * * *", // Daily at 11 PM

    shouldAct(_event: BehaviorEvent, _state: AdjutantState): boolean {
      return true;
    },

    async act(
      _event: BehaviorEvent,
      state: AdjutantState,
      comm: CommunicationManager,
    ): Promise<void> {
      try {
        const today = new Date().toISOString().split("T")[0]!;
        // Use last retro timestamp as cutoff, or start of today if no previous retro
        const lastRetroAt = state.getMeta("last_retro_at");
        const sinceCutoff = lastRetroAt ?? `${today}T00:00:00Z`;
        const metrics = gatherMetrics(state, memoryStore, taskService, sinceCutoff);

        // Generate analysis
        const wentWell = generateWentWell(metrics);
        const wentWrong = generateWentWrong(metrics);
        const actionItems = generateActionItems(wentWrong, metrics.corrections);

        const retro: NewRetrospective = {
          sessionDate: today,
          tasksCompleted: metrics.tasksCompleted,
          correctionsReceived: metrics.correctionsReceived,
          agentsUsed: metrics.agentsUsed,
          wentWell: JSON.stringify(wentWell),
          wentWrong: JSON.stringify(wentWrong),
          actionItems: JSON.stringify(actionItems),
        };

        memoryStore.insertRetrospective(retro);

        // Send formatted markdown summary to user
        const markdown = formatRetroMarkdown(today, metrics, wentWell, wentWrong, actionItems);
        await comm.sendImportant(markdown);

        // Update last retro timestamp
        state.setMeta("last_retro_at", new Date().toISOString());

        state.logDecision({
          behavior: "session-retrospective",
          action: "retrospective_generated",
          target: today,
          reason: `Completed: ${metrics.tasksCompleted}, Corrections: ${metrics.correctionsReceived}, Agents: ${metrics.agentsUsed}`,
        });
      } catch {
        // Swallow errors — behaviors must be resilient
      }
    },
  };
}
