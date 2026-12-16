/**
 * The public address leads to this server, so it must not answer anything but what is published.
 */
import { request as httpRequest, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import type Database from "better-sqlite3";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createPublicPagesApp } from "../../src/routes/public-pages.js";
import { createArtifactStore } from "../../src/services/artifact-store.js";
import { createDatabase, runMigrations } from "../../src/services/database.js";
import { createEventStore } from "../../src/services/event-store.js";
import { createProposalStore } from "../../src/services/proposal-store.js";

let db: Database.Database;
let server: Server;
const paths = { proposal: "", artifact: "", privateArtifact: "" };

/** Sends the path as it is. A URL object would resolve the ".." in it first. */
function ask(path: string, options: { method?: string; headers?: Record<string, string> } = {}) {
  return new Promise<{ status: number | undefined; body: string }>((done, fail) => {
    const { port } = server.address() as AddressInfo;
    const req = httpRequest({ host: "127.0.0.1", port, path, ...options }, (res) => {
      let body = "";
      res.on("data", (chunk: Buffer) => { body += chunk.toString(); });
      res.on("end", () => { done({ status: res.statusCode, body }); });
    });
    req.on("error", fail);
    req.end();
  });
}

beforeAll(async () => {
  db = createDatabase(":memory:");
  runMigrations(db);
  const proposalStore = createProposalStore(db);
  const artifactStore = createArtifactStore(db);

  const proposal = proposalStore.insertProposal({
    author: "raynor", title: "Order ahead", description: "So that nobody queues.", type: "product", project: "shop",
  });
  paths.proposal = `/p/${proposalStore.publishProposal(proposal.id)?.shareToken}`;
  const artifact = artifactStore.createArtifact({ title: "Customers", html: "<h1>Customers by hour</h1>" });
  paths.artifact = `/a/${artifactStore.publishArtifact(artifact.id)?.shareToken}`;
  const hidden = artifactStore.createArtifact({ title: "Wages", html: "<h1>Wages</h1>" });
  const token = artifactStore.publishArtifact(hidden.id)?.shareToken;
  artifactStore.unpublishArtifact(hidden.id);
  paths.privateArtifact = `/a/${token}`;

  const app = createPublicPagesApp({ proposalStore, artifactStore, eventStore: createEventStore(db) });
  server = app.listen(0, "127.0.0.1");
  await new Promise((ready) => server.once("listening", ready));
});

afterAll(() => {
  server.close();
  db.close();
});

describe("the public pages", () => {
  it("should serve what is published", async () => {
    const proposal = await ask(paths.proposal);
    const artifact = await ask(paths.artifact);

    expect(proposal.status).toBe(200);
    expect(proposal.body).toContain("So that nobody queues.");
    expect(artifact.status).toBe(200);
    expect(artifact.body).toContain("Customers by hour");
    expect((await ask(`${paths.artifact}/download`)).status).toBe(200);
  });

  it("should serve a published page whatever name the public address has", async () => {
    const headers = { Host: "pages.example.org", Origin: "https://example.org" };

    expect((await ask(paths.artifact, { headers })).status).toBe(200);
  });

  it("should not serve what isn't published", async () => {
    const answer = await ask(paths.privateArtifact);

    expect(answer.status).toBe(404);
    expect(answer.body).not.toContain("Wages");
  });

  it("should not have anything else", async () => {
    for (const path of [
      "/", "/api/projects", "/api/messages?limit=50", "/mcp", "/avatar", "/ws/chat", "/ngrok-api/api/requests/http",
      "/p/../api/projects", "/a/..%2f..%2fapi/projects", "//api/projects", "/P", "/api/webhooks",
    ]) {
      expect((await ask(path)).status, path).toBe(404);
    }
    expect((await ask("/api/agents/spawn", { method: "POST" })).status).toBe(404);
  });

  it("should tell the iPhone app where to go when it still has the public address", async () => {
    const answer = await ask("/api/agents");

    expect(JSON.parse(answer.body)).toMatchObject({
      success: false,
      error: { code: "PUBLISHED_PAGES_ONLY", message: expect.stringContaining("Remote Access") },
    });
  });

  it("should not open a live connection", async () => {
    const headers = {
      Connection: "Upgrade", Upgrade: "websocket", "Sec-WebSocket-Version": "13", "Sec-WebSocket-Key": "c2FtcGxlIG5vbmNlIDE2Yg==",
    };

    expect((await ask("/ws/chat", { headers })).status).toBe(404);
  });

  it("should still take webhooks, which check a signature", async () => {
    const answer = await ask("/api/webhooks/vercel", { method: "POST" });

    // No secret is set here.
    expect(answer.status).toBe(503);
  });

  it("should say what it is, so that the tunnel can't lead to another program by mistake", async () => {
    const { body } = await ask("/health");

    expect(JSON.parse(body)).toEqual({ status: "ok", serves: "published pages" });
  });
});
