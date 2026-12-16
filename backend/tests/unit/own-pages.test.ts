/**
 * Adjutant has no login unless there is an API key, so what matters is who can reach it. These are
 * requests as browsers and programs really send them.
 */
import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { mayAnswer, ownPagesOnly } from "../../src/middleware/own-pages.js";

const keys = vi.hoisted(() => ({ exist: false }));
vi.mock("../../src/services/api-key-service.js", () => ({ hasApiKeys: () => keys.exist }));

describe("who may talk to Adjutant", () => {
  beforeEach(() => {
    keys.exist = false;
  });

  it("should answer the web app under each of its addresses", () => {
    for (const address of [
      "http://localhost:4200",
      "http://127.0.0.1:4200",
      "http://[::1]:4200",
      "https://my-mac.tail1234.ts.net",
      "https://my-mac.tail1234.ts.net:8443",
      "http://192.168.1.20:4200",
    ]) {
      expect(mayAnswer("/api/tasks", { host: new URL(address).host, origin: address }), address).toBe(true);
    }
  });

  it("should answer programs, which don't name a page", () => {
    expect(mayAnswer("/mcp", { host: "localhost:4201" })).toBe(true);
    expect(mayAnswer("/api/tasks", { host: "my-mac.tail1234.ts.net:8443" })).toBe(true);
  });

  it("should refuse somebody else's website", () => {
    const website = { origin: "https://example.org" };

    expect(mayAnswer("/api/agents/spawn", { host: "localhost:4201", ...website })).toBe(false);
    expect(mayAnswer("/api/messages", { host: "my-mac.tail1234.ts.net:8443", ...website })).toBe(false);
    expect(mayAnswer("/ws/chat", { host: "localhost:4201", ...website })).toBe(false);
    expect(mayAnswer("/mcp", { host: "localhost:4201", ...website })).toBe(false);
  });

  it("should refuse a website that has its own name lead to this computer", () => {
    // It is then the same page to the browser, which no longer sends an Origin when reading.
    for (const host of ["example.org:4201", "localhost.example.org:4201", "notlocal:4201", "fake-ts.net", "127.0.0.1.example.org"]) {
      expect(mayAnswer("/api/messages", { host }), host).toBe(false);
    }
  });

  it("should refuse pages of other programs on this computer, and pages without an address", () => {
    expect(mayAnswer("/api/tasks", { host: "localhost:4201", origin: "http://localhost:3000" })).toBe(false);
    expect(mayAnswer("/api/tasks", { host: "localhost:4201", origin: "null" })).toBe(false);
  });

  it("should refuse a request that doesn't say where it was sent to", () => {
    expect(mayAnswer("/api/tasks", {})).toBe(false);
    expect(mayAnswer("/api/tasks", { host: "not a name", origin: "not an address" })).toBe(false);
  });

  it("should refuse the internet, should the Tailscale address ever be opened to it with Funnel", () => {
    const visitor = { host: "my-mac.tail1234.ts.net:8443", "tailscale-funnel-request": "?1" };

    expect(mayAnswer("/api/tasks", visitor)).toBe(false);
    expect(mayAnswer("/a/token", visitor)).toBe(true);
  });

  it("should leave to everybody what is meant for everybody", () => {
    for (const path of ["/p/token", "/a/token", "/a/token/download", "/api/webhooks/vercel", "/health"]) {
      expect(mayAnswer(path, { host: "pages.example.org", origin: "https://example.org" }), path).toBe(true);
    }
  });

  it("should leave it to the API key if there is one, except where none is asked for", () => {
    keys.exist = true;
    const website = { host: "adjutant.example.org", origin: "https://example.org" };

    expect(mayAnswer("/api/tasks", website)).toBe(true);
    expect(mayAnswer("/ws/chat", website)).toBe(true);
    for (const path of ["/mcp", "/avatar/connect", "/api/terminal/stream"]) {
      expect(mayAnswer(path, website), path).toBe(false);
    }
  });
});

describe("ownPagesOnly", () => {
  const app = express();
  app.use(ownPagesOnly);
  app.post("/api/agents/spawn", (_req, res) => { res.json({ started: true }); });

  beforeEach(() => {
    keys.exist = false;
  });

  it("should refuse a foreign website, also when the browser asks beforehand", async () => {
    const asked = await request(app)
      .options("/api/agents/spawn")
      .set({ Origin: "https://example.org", "Access-Control-Request-Method": "POST" });
    const sent = await request(app).post("/api/agents/spawn").set({ Origin: "https://example.org" });

    expect(asked.status).toBe(403);
    expect(asked.headers["access-control-allow-origin"]).toBeUndefined();
    expect(sent.status).toBe(403);
    expect(sent.body).toMatchObject({ success: false, error: { code: "FORBIDDEN" } });
  });

  it("should let the request of a program through", async () => {
    const answer = await request(app).post("/api/agents/spawn");

    expect(answer.body).toEqual({ started: true });
  });

  it("should tell browsers that any website may ask if an API key protects it", async () => {
    keys.exist = true;
    const asked = await request(app)
      .options("/api/agents/spawn")
      .set({ Origin: "https://example.org", "Access-Control-Request-Method": "POST" });

    expect(asked.status).toBe(204);
    expect(asked.headers["access-control-allow-origin"]).toBe("*");
  });
});
