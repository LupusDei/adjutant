/** Tests for POST /api/messages/broadcast: asking every agent for a status update. */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import Database from "better-sqlite3";
import express from "express";
import request from "supertest";

vi.mock("../../src/services/agent-roster.js", () => ({
  getFleetRoster: vi.fn(),
}));

import { createMessagesRouter } from "../../src/routes/messages.js";
import { getFleetRoster, type RosterEntry } from "../../src/services/agent-roster.js";
import { runMigrations } from "../../src/services/database.js";
import { createMessageStore, type MessageStore } from "../../src/services/message-store.js";

function agent(name: string, overrides: Partial<RosterEntry> = {}): RosterEntry {
  return { id: name, name, type: "agent", project: null, status: "working", transport: "tmux", injectable: true, ...overrides };
}

let db: Database.Database;
let store: MessageStore;
let app: express.Express;

beforeEach(() => {
  db = new Database(":memory:");
  runMigrations(db);
  store = createMessageStore(db);
  app = express();
  app.use("/api/messages", createMessagesRouter(store));
});

afterEach(() => {
  db.close();
});

describe("POST /api/messages/broadcast", () => {
  it("should ask every agent that is not offline, with or without a terminal here", async () => {
    vi.mocked(getFleetRoster).mockResolvedValue([
      agent("raynor"),
      agent("nova", { transport: "mcp", injectable: false, status: "idle" }),
      agent("zeratul", { status: "offline" }),
    ]);

    const res = await request(app).post("/api/messages/broadcast");

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ sent: ["raynor", "nova"], count: 2 });
    const [message] = store.getMessages({ agentId: "nova" });
    expect(message).toMatchObject({ recipient: "nova", role: "user" });
    expect(message?.body).toContain("set_status");
    expect(store.getMessages({ agentId: "zeratul" })).toEqual([]);
  });

  it("should send nothing when nobody is around", async () => {
    vi.mocked(getFleetRoster).mockResolvedValue([]);

    const res = await request(app).post("/api/messages/broadcast");

    expect(res.body.data).toEqual({ sent: [], count: 0 });
  });
});
