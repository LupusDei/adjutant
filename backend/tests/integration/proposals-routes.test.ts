/**
 * Integration tests for the proposal publish/unpublish REST endpoints and the extended
 * GET payload (adj-200.2.6).
 *
 *  - POST /api/proposals/:id/publish    → 200, returns the full public URL, sets public
 *  - POST /api/proposals/:id/unpublish  → 200, revokes → public GET /p/:token 404s
 *  - GET  /api/proposals/:id            → payload includes html, isPublic, shareToken, publishedAt
 *  - every answer with a published proposal has the link for others (publicUrl)
 *
 * Mounts BOTH the authed proposals router and the public /p router so the end-to-end
 * revoke (publish → unpublish → 404) is proven across the trust boundary.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import http from "node:http";

import express, { type Express } from "express";
import Database from "better-sqlite3";
import supertest from "supertest";

import { runMigrations } from "../../src/services/database.js";
import { createProposalStore, type ProposalStore } from "../../src/services/proposal-store.js";
import { createProposalsRouter } from "../../src/routes/proposals.js";
import { createPublicProposalsRouter } from "../../src/routes/public-proposals.js";

// No tunnel, whatever else runs on this computer.
vi.mock("../../src/services/tunnel-service.js", () => ({ tunnelAddress: () => Promise.resolve(null) }));

/** What a request from the phone has with it. */
const throughTailscale = { "X-Forwarded-Proto": "https", "X-Forwarded-Host": "my-mac.tail1234.ts.net:8443" };

let app: Express;
let server: http.Server;
let db: Database.Database;
let store: ProposalStore;

beforeEach(async () => {
  vi.stubEnv("ADJUTANT_PUBLIC_URL", undefined);
  vi.stubEnv("NGROK_DOMAIN", undefined);
  db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  runMigrations(db);
  store = createProposalStore(db);

  app = express();
  app.set("trust proxy", "loopback");
  app.use(express.json());
  app.use("/api/proposals", createProposalsRouter(store));
  app.use("/p", createPublicProposalsRouter(store));

  await new Promise<void>((resolve) => {
    server = app.listen(0, () => {
      resolve();
    });
  });
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await new Promise<void>((resolve) => {
    server.close(() => {
      resolve();
    });
  });
  db.close();
});

function seed(): string {
  return store.insertProposal({
    author: "agent",
    title: "Routes Proposal",
    description: "A markdown summary.",
    type: "engineering",
    project: "adjutant",
  }).id;
}

describe("POST /api/proposals/:id/publish", () => {
  it("should publish the proposal and return the full public URL", async () => {
    const id = seed();

    const res = await supertest(app).post(`/api/proposals/${id}/publish`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.proposal.isPublic).toBe(true);
    expect(res.body.data.proposal.shareToken).toMatch(/^[0-9A-Za-z]{16,}$/);
    expect(res.body.data.publicUrl).toContain(`/p/${res.body.data.proposal.shareToken}`);
    expect(res.body.data.publicUrl).toMatch(/^https?:\/\//);
  });

  it("should make the published proposal reachable via the public route", async () => {
    const id = seed();
    const publish = await supertest(app).post(`/api/proposals/${id}/publish`);
    const token = publish.body.data.proposal.shareToken;

    const page = await supertest(app).get(`/p/${token}`);
    expect(page.status).toBe(200);
    expect(page.headers["content-type"]).toMatch(/text\/html/);
  });

  it("should return 404 for an unknown proposal id", async () => {
    const res = await supertest(app).post(`/api/proposals/does-not-exist/publish`);
    expect(res.status).toBe(404);
    expect(res.body.success).toBe(false);
  });

  it("should link to the public address, not to the one that only the user's devices reach", async () => {
    vi.stubEnv("ADJUTANT_PUBLIC_URL", "https://pages.example.org");
    const id = seed();

    const published = await supertest(app).post(`/api/proposals/${id}/publish`).set(throughTailscale);
    const link = `https://pages.example.org/p/${published.body.data.proposal.shareToken}`;
    const single = await supertest(app).get(`/api/proposals/${id}`).set(throughTailscale);
    const list = await supertest(app).get("/api/proposals").set(throughTailscale);
    const accepted = await supertest(app).patch(`/api/proposals/${id}`).send({ status: "accepted" });

    expect(published.body.data.publicUrl).toBe(link);
    expect(published.body.data.proposal.publicUrl).toBe(link);
    expect(single.body.data.publicUrl).toBe(link);
    expect(list.body.data[0].publicUrl).toBe(link);
    expect(accepted.body.data.publicUrl).toBe(link);
  });

  it("should link to where the user is if there is no public address", async () => {
    const id = seed();

    const res = await supertest(app).post(`/api/proposals/${id}/publish`).set(throughTailscale);

    expect(res.body.data.publicUrl).toBe(`https://my-mac.tail1234.ts.net:8443/p/${res.body.data.proposal.shareToken}`);
  });

  it("should not give a link to a proposal that isn't published", async () => {
    const id = seed();
    await supertest(app).post(`/api/proposals/${id}/publish`);
    await supertest(app).post(`/api/proposals/${id}/unpublish`);

    expect((await supertest(app).get(`/api/proposals/${id}`)).body.data.publicUrl).toBeUndefined();
  });
});

describe("POST /api/proposals/:id/unpublish", () => {
  it("should unpublish and revoke public access (next /p/:token is 404)", async () => {
    const id = seed();
    const publish = await supertest(app).post(`/api/proposals/${id}/publish`);
    const token = publish.body.data.proposal.shareToken;
    expect((await supertest(app).get(`/p/${token}`)).status).toBe(200);

    const res = await supertest(app).post(`/api/proposals/${id}/unpublish`);
    expect(res.status).toBe(200);
    expect(res.body.data.proposal.isPublic).toBe(false);

    const page = await supertest(app).get(`/p/${token}`);
    expect(page.status).toBe(404);
  });

  it("should return 404 for an unknown proposal id", async () => {
    const res = await supertest(app).post(`/api/proposals/nope/unpublish`);
    expect(res.status).toBe(404);
    expect(res.body.success).toBe(false);
  });
});

describe("GET /api/proposals/:id payload (adj-200)", () => {
  it("should include html, isPublic, shareToken, and publishedAt", async () => {
    const id = seed();
    store.setHtml(id, "<h1>Body</h1>");
    await supertest(app).post(`/api/proposals/${id}/publish`);

    const res = await supertest(app).get(`/api/proposals/${id}`);

    expect(res.status).toBe(200);
    expect(res.body.data.html).toBe("<h1>Body</h1>");
    expect(res.body.data.isPublic).toBe(true);
    expect(res.body.data.shareToken).toMatch(/^[0-9A-Za-z]{16,}$/);
    expect(res.body.data.publishedAt).toBeTruthy();
  });

  it("should report isPublic false and no token for a private proposal", async () => {
    const id = seed();
    const res = await supertest(app).get(`/api/proposals/${id}`);
    expect(res.status).toBe(200);
    expect(res.body.data.isPublic).toBe(false);
    expect(res.body.data.shareToken ?? null).toBeNull();
  });
});
