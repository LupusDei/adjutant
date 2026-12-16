/**
 * The key check in front of the API. This computer needs none, so that the first key doesn't lock
 * out the web app here, the command line and the agents. Other devices need one.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import express from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { apiKeyAuth } from "../../src/middleware/api-key.js";
import { generateApiKey } from "../../src/services/api-key-service.js";

/** What Tailscale and the gate add to a request from the phone. */
const FROM_PHONE = { "X-Forwarded-For": "100.101.102.103", "Tailscale-User-Login": "someone@example.com" };

const app = express();
app.use(apiKeyAuth);
app.get("/health", (_req, res) => res.json({ status: "ok" }));
app.get("/api/test", (_req, res) => res.json({ data: "protected" }));
app.get("/p/:token", (_req, res) => res.type("html").send("<html></html>"));

let folder: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "adjutant-api-key-"));
  process.env["API_KEYS_PATH"] = join(folder, "api-keys.json");
});

afterEach(() => {
  delete process.env["API_KEYS_PATH"];
  rmSync(folder, { recursive: true, force: true });
});

describe("apiKeyAuth", () => {
  it("should answer this computer without a key, also when there are keys", async () => {
    generateApiKey("phone");

    const answer = await request(app).get("/api/test");

    expect(answer.status).toBe(200);
    expect(answer.body).toEqual({ data: "protected" });
  });

  it("should also answer this computer when it sends an old key, such as one the web app kept", async () => {
    generateApiKey("phone");

    const answer = await request(app).get("/api/test").set("Authorization", "Bearer adj_revoked");

    expect(answer.status).toBe(200);
  });

  it("should want a valid key from another device", async () => {
    const key = generateApiKey("phone");

    const without = await request(app).get("/api/test").set(FROM_PHONE);
    const wrong = await request(app).get("/api/test").set(FROM_PHONE).set("Authorization", "Bearer adj_wrong");
    const right = await request(app).get("/api/test").set(FROM_PHONE).set("Authorization", `bearer ${key}`);
    const inCookie = await request(app).get("/api/test").set(FROM_PHONE).set("Cookie", `adjutant_key=${key}`);

    expect(without.status).toBe(401);
    expect(without.body).toMatchObject({ success: false, error: { code: "UNAUTHORIZED" } });
    expect(wrong.status).toBe(401);
    expect(right.status).toBe(200);
    expect(inCookie.status).toBe(200);
  });

  it("should let no other device in while there is no key at all", async () => {
    const answer = await request(app).get("/api/test").set(FROM_PHONE);

    expect(answer.status).toBe(401);
  });

  it("should leave published pages and the health check to everybody", async () => {
    generateApiKey("phone");

    expect((await request(app).get("/health").set(FROM_PHONE)).status).toBe(200);
    expect((await request(app).get("/p/sometoken123456789").set(FROM_PHONE)).status).toBe(200);
  });
});
