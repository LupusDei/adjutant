import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import express from "express";
import request from "supertest";
import type Database from "better-sqlite3";

// No tunnel, whatever else runs on this computer.
vi.mock("../../src/services/tunnel-service.js", () => ({ tunnelAddress: () => Promise.resolve(null) }));

let testDir: string;
let db: Database.Database;
let app: express.Express;

function freshTestDir(): string {
  const dir = join(tmpdir(), `adjutant-artifactroute-test-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

async function setupDb(): Promise<Database.Database> {
  const { createDatabase, runMigrations } = await import("../../src/services/database.js");
  const instance = createDatabase(join(testDir, "test.db"));
  runMigrations(instance);
  return instance;
}

async function createArtifactViaApi(body: Record<string, unknown>): Promise<string> {
  const res = await request(app).post("/api/artifacts").send(body);
  return res.body.data.id as string;
}

describe("artifacts-routes", () => {
  beforeEach(async () => {
    vi.stubEnv("ADJUTANT_PUBLIC_URL", "https://pages.example.org");
    testDir = freshTestDir();
    db = await setupDb();

    const { createArtifactStore } = await import("../../src/services/artifact-store.js");
    const { createArtifactsRouter } = await import("../../src/routes/artifacts.js");
    const store = createArtifactStore(db);

    app = express();
    // Mirror the production body limit (src/index.ts: express.json({ limit: "1mb" }))
    // so oversized bodies reach the Zod cap boundary rather than express's default 100kb.
    app.use(express.json({ limit: "1mb" }));
    app.use("/api/artifacts", createArtifactsRouter(store));
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    db.close();
    rmSync(testDir, { recursive: true, force: true });
  });

  describe("POST /api/artifacts", () => {
    it("should create an artifact and return 201", async () => {
      const res = await request(app)
        .post("/api/artifacts")
        .send({ title: "My Page", html: "<h1>Hi</h1>", description: "d" });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.data.title).toBe("My Page");
      expect(res.body.data.id).toBeTruthy();
      expect(res.body.data.isPublic).toBe(false);
    });

    it("should reject a missing title with 400", async () => {
      const res = await request(app).post("/api/artifacts").send({ html: "<h1>Hi</h1>" });
      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
    });

    it("should reject a missing html with 400", async () => {
      const res = await request(app).post("/api/artifacts").send({ title: "No body" });
      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
    });

    // adj-j7az6.5.7 — size caps at the UNAUTHENTICATED-compute boundary. The /a/:token
    // route sanitizes each html body per request, so an unbounded blob is a
    // compute-amplification DoS. The REST schema must cap html/title/description/slug
    // exactly like the MCP create_artifact tool (shared MAX_* constants).
    it("should reject html over the 256 KiB cap with 400", async () => {
      const oversized = "a".repeat(256 * 1024 + 1);
      const res = await request(app).post("/api/artifacts").send({ title: "T", html: oversized });
      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
    });

    it("should accept html exactly at the 256 KiB cap", async () => {
      const atCap = "a".repeat(256 * 1024);
      const res = await request(app).post("/api/artifacts").send({ title: "T", html: atCap });
      expect(res.status).toBe(201);
    });

    it("should reject a title over the cap with 400", async () => {
      const res = await request(app)
        .post("/api/artifacts")
        .send({ title: "x".repeat(301), html: "<p>x</p>" });
      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
    });

    it("should reject a description over the cap with 400", async () => {
      const res = await request(app)
        .post("/api/artifacts")
        .send({ title: "T", html: "<p>x</p>", description: "d".repeat(2001) });
      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
    });

    it("should reject a slug over the cap with 400", async () => {
      const res = await request(app)
        .post("/api/artifacts")
        .send({ title: "T", html: "<p>x</p>", slug: "s".repeat(201) });
      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
    });
  });

  describe("GET /api/artifacts", () => {
    it("should list artifacts newest-first", async () => {
      const id1 = await createArtifactViaApi({ title: "One", html: "<p>1</p>" });
      const id2 = await createArtifactViaApi({ title: "Two", html: "<p>2</p>" });

      const res = await request(app).get("/api/artifacts");
      expect(res.status).toBe(200);
      expect(res.body.data.map((a: { id: string }) => a.id)).toEqual([id2, id1]);
    });

    it("should return an empty array when none exist", async () => {
      const res = await request(app).get("/api/artifacts");
      expect(res.status).toBe(200);
      expect(res.body.data).toEqual([]);
    });
  });

  describe("GET /api/artifacts/:id", () => {
    it("should return an artifact by id", async () => {
      const id = await createArtifactViaApi({ title: "Get", html: "<p>g</p>" });
      const res = await request(app).get(`/api/artifacts/${id}`);
      expect(res.status).toBe(200);
      expect(res.body.data.id).toBe(id);
    });

    it("should 404 for unknown id", async () => {
      const res = await request(app).get("/api/artifacts/nope");
      expect(res.status).toBe(404);
      expect(res.body.success).toBe(false);
    });
  });

  describe("PATCH /api/artifacts/:id", () => {
    it("should update fields and return 200", async () => {
      const id = await createArtifactViaApi({ title: "Old", html: "<p>o</p>" });
      const res = await request(app).patch(`/api/artifacts/${id}`).send({ title: "New" });
      expect(res.status).toBe(200);
      expect(res.body.data.title).toBe("New");
    });

    it("should 404 for unknown id", async () => {
      const res = await request(app).patch("/api/artifacts/nope").send({ title: "x" });
      expect(res.status).toBe(404);
    });

    it("should 400 for an empty update body", async () => {
      const id = await createArtifactViaApi({ title: "T", html: "<p>t</p>" });
      const res = await request(app).patch(`/api/artifacts/${id}`).send({});
      expect(res.status).toBe(400);
    });

    // adj-j7az6.5.7 — the update path shares the same size caps as create.
    it("should 400 when updating html over the 256 KiB cap", async () => {
      const id = await createArtifactViaApi({ title: "T", html: "<p>t</p>" });
      const oversized = "a".repeat(256 * 1024 + 1);
      const res = await request(app).patch(`/api/artifacts/${id}`).send({ html: oversized });
      expect(res.status).toBe(400);
    });
  });

  describe("DELETE /api/artifacts/:id", () => {
    it("should delete an artifact and return 200", async () => {
      const id = await createArtifactViaApi({ title: "Del", html: "<p>d</p>" });
      const res = await request(app).delete(`/api/artifacts/${id}`);
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);

      const after = await request(app).get(`/api/artifacts/${id}`);
      expect(after.status).toBe(404);
    });

    it("should 404 when deleting an unknown id", async () => {
      const res = await request(app).delete("/api/artifacts/nope");
      expect(res.status).toBe(404);
    });
  });

  describe("POST /api/artifacts/:id/publish", () => {
    it("should publish and return a full /a/:token public URL", async () => {
      const id = await createArtifactViaApi({ title: "Pub", html: "<p>p</p>" });
      const res = await request(app).post(`/api/artifacts/${id}/publish`);

      expect(res.status).toBe(200);
      expect(res.body.data.artifact.isPublic).toBe(true);
      const token = res.body.data.artifact.shareToken as string;
      expect(token).toBeTruthy();
      expect(res.body.data.publicUrl).toBe(`https://pages.example.org/a/${token}`);
    });

    it("should have the link in every answer from then on", async () => {
      const id = await createArtifactViaApi({ title: "Pub", html: "<p>p</p>" });
      const link = (await request(app).post(`/api/artifacts/${id}/publish`)).body.data.publicUrl as string;

      expect((await request(app).get(`/api/artifacts/${id}`)).body.data.publicUrl).toBe(link);
      expect((await request(app).get("/api/artifacts")).body.data[0].publicUrl).toBe(link);
      const changed = await request(app).patch(`/api/artifacts/${id}`).send({ title: "New" });
      expect(changed.body.data.publicUrl).toBe(link);

      const unpublished = await request(app).post(`/api/artifacts/${id}/unpublish`);
      expect(unpublished.body.data.artifact.publicUrl).toBeUndefined();
      expect((await request(app).get(`/api/artifacts/${id}`)).body.data.publicUrl).toBeUndefined();
    });

    it("should 404 when publishing an unknown id", async () => {
      const res = await request(app).post("/api/artifacts/nope/publish");
      expect(res.status).toBe(404);
    });
  });

  describe("POST /api/artifacts/:id/unpublish", () => {
    it("should unpublish and return the artifact", async () => {
      const id = await createArtifactViaApi({ title: "U", html: "<p>u</p>" });
      await request(app).post(`/api/artifacts/${id}/publish`);
      const res = await request(app).post(`/api/artifacts/${id}/unpublish`);

      expect(res.status).toBe(200);
      expect(res.body.data.artifact.isPublic).toBe(false);
    });

    it("should 404 when unpublishing an unknown id", async () => {
      const res = await request(app).post("/api/artifacts/nope/unpublish");
      expect(res.status).toBe(404);
    });
  });

  describe("GET /api/artifacts/:id/download", () => {
    it("should serve the composed document as an attachment", async () => {
      const id = await createArtifactViaApi({ title: "Report", html: "<h1>Report</h1>", slug: "quarterly-report" });
      const res = await request(app).get(`/api/artifacts/${id}/download`);

      expect(res.status).toBe(200);
      expect(res.headers["content-type"]).toContain("text/html");
      expect(res.headers["content-disposition"]).toContain("attachment");
      expect(res.headers["content-disposition"]).toContain("quarterly-report.html");
      expect(res.text).toMatch(/^<!DOCTYPE html>/i);
      expect(res.text).toContain("<h1>Report</h1>");
    });

    it("should derive a filename from the title when no slug is set", async () => {
      const id = await createArtifactViaApi({ title: "Hello World Page", html: "<p>x</p>" });
      const res = await request(app).get(`/api/artifacts/${id}/download`);

      expect(res.status).toBe(200);
      expect(res.headers["content-disposition"]).toContain("hello-world-page.html");
    });

    it("should 404 for an unknown id", async () => {
      const res = await request(app).get("/api/artifacts/nope/download");
      expect(res.status).toBe(404);
    });

    // adj-j7az6.5.3 — cross-client filename parity. When neither slug nor a
    // sluggable title yields a name, the fallback MUST be `artifact-<id>.html` to
    // match the iOS (artifactDownloadFilename) and web (api.artifacts.download)
    // clients and the documented contract — NOT a bare `<id>.html`.
    it("should fall back to artifact-<id>.html when the title has no sluggable chars", async () => {
      const id = await createArtifactViaApi({ title: "!!!", html: "<p>x</p>" });
      const res = await request(app).get(`/api/artifacts/${id}/download`);

      expect(res.status).toBe(200);
      expect(res.headers["content-disposition"]).toContain(`artifact-${id}.html`);
    });
  });
});
