/** Making, listing and revoking access keys, which only this computer may do. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import express from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ownPagesOnly } from "../../src/middleware/own-pages.js";
import { keysRouter } from "../../src/routes/keys.js";
import { validateApiKey } from "../../src/services/api-key-service.js";

const app = express();
app.use(ownPagesOnly);
app.use(express.json());
app.use("/api/keys", keysRouter);

/** The web app on this computer. */
const HERE = { Host: "localhost:4200", Origin: "http://localhost:4200" };

let folder: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "adjutant-keys-routes-"));
  process.env["API_KEYS_PATH"] = join(folder, "api-keys.json");
});

afterEach(() => {
  delete process.env["API_KEYS_PATH"];
  rmSync(folder, { recursive: true, force: true });
});

describe("/api/keys", () => {
  it("should show a new key once, and afterwards only what it is for", async () => {
    const made = await request(app).post("/api/keys").set(HERE).send({ label: "phone" });
    const listed = await request(app).get("/api/keys").set(HERE);

    expect(made.status).toBe(201);
    expect(made.body.data).toEqual({ key: expect.stringMatching(/^adj_[0-9a-f]{64}$/), id: expect.any(String), label: "phone", createdAt: expect.any(String) });
    expect(validateApiKey(made.body.data.key)).toBe(true);
    expect(listed.body.data).toEqual([{ id: made.body.data.id, label: "phone", createdAt: made.body.data.createdAt }]);
    expect(JSON.stringify(listed.body)).not.toContain(made.body.data.key.slice(4));
  });

  it("should revoke a key, which then no longer opens anything", async () => {
    const { key, id } = (await request(app).post("/api/keys").set(HERE).send({})).body.data;

    const revoked = await request(app).delete(`/api/keys/${id}`).set(HERE);
    const again = await request(app).delete(`/api/keys/${id}`).set(HERE);

    expect(revoked.status).toBe(200);
    expect(validateApiKey(key)).toBe(false);
    expect(again.status).toBe(404);
  });

  it("should refuse a name that is too long", async () => {
    const answer = await request(app).post("/api/keys").set(HERE).send({ label: "x".repeat(81) });

    expect(answer.status).toBe(400);
  });

  it("should not let another device make or revoke keys, also with a valid key", async () => {
    const { key, id } = (await request(app).post("/api/keys").set(HERE).send({ label: "phone" })).body.data;
    const phone = { Host: "my-mac.tail1234.ts.net:8443", "X-Forwarded-For": "100.101.102.103", Authorization: `Bearer ${key}` };

    expect((await request(app).get("/api/keys").set(phone)).status).toBe(403);
    expect((await request(app).post("/api/keys").set(phone).send({})).status).toBe(403);
    expect((await request(app).delete(`/api/keys/${id}`).set(phone)).status).toBe(403);
    expect(validateApiKey(key)).toBe(true);
  });

  it("should not let another website make keys", async () => {
    const answer = await request(app).post("/api/keys").set({ Host: "localhost:4200", Origin: "https://example.org" }).send({});

    expect(answer.status).toBe(403);
  });
});
