/**
 * Who may talk to Adjutant: this computer without a key, your other devices with one, and other
 * websites not at all. These are requests as browsers, programs and Tailscale really send them.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import express from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { judge, mayAnswer, ownPagesOnly } from "../../src/middleware/own-pages.js";
import { generateApiKey } from "../../src/services/api-key-service.js";

let folder: string;

/** Keys are in a file of their own for each test, and there are none at first. */
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "adjutant-own-pages-"));
  process.env["API_KEYS_PATH"] = join(folder, "api-keys.json");
});

afterEach(() => {
  delete process.env["API_KEYS_PATH"];
  rmSync(folder, { recursive: true, force: true });
});

/** The phone, as Tailscale and the gate pass it on. */
const phone = (more: Record<string, string> = {}) => ({
  host: "my-mac.tail1234.ts.net:8443",
  "x-forwarded-for": "100.101.102.103",
  "tailscale-user-login": "someone@example.com",
  ...more,
});

describe("who may talk to Adjutant", () => {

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

  it("should answer this computer without a key, also when there are keys", () => {
    generateApiKey("phone");

    expect(mayAnswer("/api/tasks", { host: "localhost:4200", origin: "http://localhost:4200" })).toBe(true);
    expect(mayAnswer("/ws/chat", { host: "localhost:4200", origin: "http://localhost:4200" })).toBe(true);
    expect(mayAnswer("/mcp", { host: "127.0.0.1:4201" })).toBe(true);
    // The hooks of Claude sessions here (hooks/report.sh), which send no key.
    expect(judge("/hooks/claude", { host: "127.0.0.1:4201" })).toBe("yes");
    expect(mayAnswer("/api/keys", { host: "127.0.0.1:4201" })).toBe(true);
  });

  it("should want a key from another device, everywhere but on published pages", () => {
    const key = generateApiKey("phone");

    for (const path of ["/api/tasks", "/ws/chat", "/mcp", "/hooks/claude", "/avatar/connect"]) {
      expect(judge(path, phone()), path).toBe("needs-key");
      expect(judge(path, phone({ authorization: "Bearer adj_wrong" })), path).toBe("needs-key");
      expect(judge(path, phone({ authorization: `Bearer ${key}` })), path).toBe("yes");
      expect(judge(path, phone({ cookie: `adjutant_key=${key}` })), path).toBe("yes");
    }
    expect(judge("/a/token", phone())).toBe("yes");
  });

  it("should let no other device in while there is no key at all", () => {
    expect(judge("/api/tasks", phone())).toBe("needs-key");
    expect(judge("/api/tasks", phone({ authorization: "Bearer adj_anything" }))).toBe("needs-key");
  });

  it("should let keys be made and revoked only on this computer", () => {
    const key = generateApiKey("phone");

    expect(judge("/api/keys", phone({ authorization: `Bearer ${key}` }))).toBe("foreign");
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

  it("should still refuse other websites when there are keys, unless they send one", () => {
    const key = generateApiKey("phone");
    const website = { host: "localhost:4200", origin: "https://example.org" };

    expect(mayAnswer("/api/tasks", website)).toBe(false);
    expect(mayAnswer("/ws/chat", website)).toBe(false);
    expect(mayAnswer("/api/tasks", { ...website, authorization: "Bearer adj_wrong" })).toBe(false);
    expect(mayAnswer("/api/tasks", { ...website, authorization: `Bearer ${key}` })).toBe(true);
    for (const path of ["/mcp", "/hooks/claude", "/hooks/claude/prompt/x/wait", "/avatar/connect", "/api/keys"]) {
      expect(mayAnswer(path, { ...website, authorization: `Bearer ${key}` }), path).toBe(false);
    }
  });
});

describe("ownPagesOnly", () => {
  const app = express();
  app.use(ownPagesOnly);
  app.post("/api/agents/spawn", (_req, res) => { res.json({ started: true }); });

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

  it("should say that a key is missing, to another device that has none", async () => {
    generateApiKey("phone");

    const answer = await request(app).post("/api/agents/spawn").set(phone());

    expect(answer.status).toBe(401);
    expect(answer.body).toMatchObject({ success: false, error: { code: "UNAUTHORIZED" } });
  });

  it("should tell browsers that any website may ask if an API key protects it", async () => {
    generateApiKey("phone");
    const asked = await request(app)
      .options("/api/agents/spawn")
      .set({ Origin: "https://example.org", "Access-Control-Request-Method": "POST" });

    expect(asked.status).toBe(204);
    expect(asked.headers["access-control-allow-origin"]).toBe("*");
  });
});
