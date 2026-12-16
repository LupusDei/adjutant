/**
 * Schedule tools: a session reminds itself, and sees and changes only its own schedules.
 * Real schedule store on an in-memory database, real stimulus engine, real MCP client.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Database from "better-sqlite3";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

const SESSIONS: Record<string, string> = { "sess-kerrigan": "kerrigan", "sess-raynor": "raynor" };

vi.mock("../../../src/services/mcp-server.js", () => ({
  getAgentBySession: (sessionId: string) => SESSIONS[sessionId],
}));

import { CronScheduleStore } from "../../../src/services/adjutant/cron-schedule-store.js";
import { StimulusEngine } from "../../../src/services/adjutant/stimulus-engine.js";
import { runMigrations } from "../../../src/services/database.js";
import { registerScheduleTools } from "../../../src/services/mcp-tools/schedules.js";

let db: Database.Database;
let store: CronScheduleStore;
let engine: StimulusEngine;
let clients: Client[];

beforeEach(() => {
  db = new Database(":memory:");
  runMigrations(db);
  store = new CronScheduleStore(db);
  engine = new StimulusEngine();
  clients = [];
});

afterEach(async () => {
  await Promise.all(clients.map((c) => c.close()));
  engine.destroy();
  db.close();
});

async function call(name: string, args: Record<string, unknown>, sessionId = "sess-kerrigan") {
  const server = new McpServer({ name: "test", version: "0" });
  registerScheduleTools(server, store, engine);
  const client = new Client({ name: "test", version: "0" });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  serverSide.sessionId = sessionId;
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  clients.push(client);
  const result = await client.callTool({ name, arguments: args });
  const text = (result.content as { text: string }[])[0]?.text ?? "";
  return { isError: result.isError === true, text, json: () => JSON.parse(text) as Record<string, unknown> };
}

describe("schedule tools", () => {
  it("offers exactly the schedule tools", async () => {
    const server = new McpServer({ name: "test", version: "0" });
    registerScheduleTools(server, store, engine);
    const client = new Client({ name: "test", version: "0" });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
    clients.push(client);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      "cancel_schedule",
      "create_schedule",
      "list_schedules",
      "pause_schedule",
      "resume_schedule",
    ]);
  });

  it("creates a schedule for the calling session's agent", async () => {
    const result = await call("create_schedule", { cron: "*/15 * * * *", reason: "Check the build" });

    expect(result.json()).toMatchObject({ success: true, cronExpr: "*/15 * * * *" });
    const [schedule] = store.listByAgent("kerrigan");
    expect(schedule).toMatchObject({ reason: "Check the build", targetAgent: "kerrigan", createdBy: "kerrigan" });
    expect(engine.getPendingSchedule().recurringSchedules).toHaveLength(1);
  });

  it("rejects a bad cron expression", async () => {
    const result = await call("create_schedule", { cron: "whenever", reason: "x" });
    expect(result.json()).toMatchObject({ success: false });
    expect(store.listAll()).toHaveLength(0);
  });

  it("lists only the caller's schedules", async () => {
    await call("create_schedule", { cron: "0 * * * *", reason: "mine" });
    await call("create_schedule", { cron: "0 * * * *", reason: "theirs" }, "sess-raynor");

    const schedules = (await call("list_schedules", {})).json()["schedules"] as { reason: string }[];
    expect(schedules.map((s) => s.reason)).toEqual(["mine"]);
  });

  it("pauses, resumes and cancels the caller's own schedule", async () => {
    const id = (await call("create_schedule", { cron: "0 * * * *", reason: "r" })).json()["id"] as string;

    expect((await call("pause_schedule", { id })).json()).toMatchObject({ enabled: false });
    expect(store.getById(id)?.enabled).toBe(false);
    expect((await call("resume_schedule", { id })).json()).toMatchObject({ enabled: true });
    expect(store.getById(id)?.enabled).toBe(true);
    expect((await call("cancel_schedule", { id })).json()).toMatchObject({ success: true });
    expect(store.getById(id)).toBeUndefined();
  });

  it("refuses to touch another session's schedule", async () => {
    const id = (await call("create_schedule", { cron: "0 * * * *", reason: "r" }, "sess-raynor")).json()["id"] as string;

    for (const tool of ["pause_schedule", "resume_schedule", "cancel_schedule"]) {
      expect((await call(tool, { id })).json()).toMatchObject({ success: false });
    }
    expect(store.getById(id)?.enabled).toBe(true);
  });

  it("answers a session it doesn't know with an error", async () => {
    const result = await call("list_schedules", {}, "sess-unknown");
    expect(result.isError).toBe(true);
  });
});
