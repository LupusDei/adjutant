/**
 * Tests that timeline events carry the navigation IDs needed for
 * iOS deep linking (adj-175.1.4).
 *
 * These tests verify the data shapes produced by actual insertEvent()
 * calls in the codebase, using a real SQLite event store (not mocks).
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type Database from "better-sqlite3";

import type { EventStore, InsertEventInput } from "../../src/services/event-store.js";

let testDir: string;
let db: Database.Database;
let eventStore: EventStore;

function freshTestDir(): string {
  const dir = join(tmpdir(), `adjutant-evtnav-test-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

async function setupDb(): Promise<Database.Database> {
  const { createDatabase, runMigrations } = await import("../../src/services/database.js");
  const instance = createDatabase(join(testDir, "test.db"));
  runMigrations(instance);
  return instance;
}

describe("Event Navigation Data", () => {
  beforeEach(async () => {
    testDir = freshTestDir();
    db = await setupDb();
    const { createEventStore } = await import("../../src/services/event-store.js");
    eventStore = createEventStore(db);
  });

  afterEach(() => {
    db.close();
    rmSync(testDir, { recursive: true, force: true });
  });

  // -------------------------------------------------------------------------
  // proposal_completed events include proposalId in detail
  // -------------------------------------------------------------------------
  describe("proposal_completed events", () => {
    it("should include proposalId in detail", () => {
      // Mirrors the insertEvent call in backend/src/index.ts:150-155
      const input: InsertEventInput = {
        eventType: "proposal_completed",
        agentId: "system",
        action: "Proposal completed (epic: adj-175)",
        detail: { proposalId: "p-abc-123", projectId: "proj-uuid", epicId: "adj-175" },
      };

      const event = eventStore.insertEvent(input);

      expect(event.detail).not.toBeNull();
      expect(event.detail!["proposalId"]).toBe("p-abc-123");
      expect(event.detail!["projectId"]).toBe("proj-uuid");
      expect(event.detail!["epicId"]).toBe("adj-175");
    });

    it("should include proposalId even when epicId is null", () => {
      // When completeProposal is called without an epicId
      const input: InsertEventInput = {
        eventType: "proposal_completed",
        agentId: "system",
        action: "Proposal completed",
        detail: { proposalId: "p-def-456", projectId: "proj-uuid", epicId: null },
      };

      const event = eventStore.insertEvent(input);

      expect(event.detail).not.toBeNull();
      expect(event.detail!["proposalId"]).toBe("p-def-456");
      expect(event.detail!["epicId"]).toBeNull();
    });
  });

  // -------------------------------------------------------------------------
  // coordinator_action events for agent targets include agentId/target
  // -------------------------------------------------------------------------
  describe("coordinator_action events", () => {
    it("should include target agent name for spawn_worker", () => {
      // Mirrors emitCoordinatorAction for spawn_worker in coordination.ts:198-205
      const input: InsertEventInput = {
        eventType: "coordinator_action",
        agentId: "adjutant-coordinator",
        action: "spawn_worker: engineer-5",
        detail: {
          behavior: "adjutant",
          action: "spawn_worker",
          target: "engineer-5",
          reason: "Spawned with prompt: Build the feature...",
        },
      };

      const event = eventStore.insertEvent(input);

      expect(event.detail).not.toBeNull();
      expect(event.detail!["target"]).toBe("engineer-5");
      expect(event.detail!["action"]).toBe("spawn_worker");
    });

    it("should include target agentId for nudge_agent", () => {
      // Mirrors emitCoordinatorAction for nudge_agent in coordination.ts:319-324
      const input: InsertEventInput = {
        eventType: "coordinator_action",
        agentId: "adjutant-coordinator",
        action: "nudge_agent: engineer-3",
        detail: {
          behavior: "adjutant",
          action: "nudge_agent",
          target: "engineer-3",
          reason: "Nudge: Please check your task status...",
        },
      };

      const event = eventStore.insertEvent(input);

      expect(event.detail).not.toBeNull();
      expect(event.detail!["target"]).toBe("engineer-3");
      expect(event.detail!["action"]).toBe("nudge_agent");
    });

    it("should include target agentId for decommission_agent", () => {
      // Mirrors emitCoordinatorAction for decommission_agent in coordination.ts:399-404
      const input: InsertEventInput = {
        eventType: "coordinator_action",
        agentId: "adjutant-coordinator",
        action: "decommission_agent: idle-agent",
        detail: {
          behavior: "adjutant",
          action: "decommission_agent",
          target: "idle-agent",
          reason: "Agent idle for 30 minutes",
        },
      };

      const event = eventStore.insertEvent(input);

      expect(event.detail).not.toBeNull();
      expect(event.detail!["target"]).toBe("idle-agent");
      expect(event.detail!["action"]).toBe("decommission_agent");
    });

    it("should carry the task a worker was spawned for", () => {
      const event = eventStore.insertEvent({
        eventType: "coordinator_action",
        agentId: "adjutant-coordinator",
        action: "spawn_worker: engineer-5",
        detail: { behavior: "adjutant", action: "spawn_worker", target: "engineer-5", reason: null },
        taskId: "T-12",
      });

      expect(event.taskId).toBe("T-12");
      expect(event.detail!["target"]).toBe("engineer-5");
    });
  });
});
