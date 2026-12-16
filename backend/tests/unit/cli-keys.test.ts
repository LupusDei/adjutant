/**
 * `adjutant keys`, against the real routes of a server on this computer, with keys in a file of
 * their own.
 */
import { mkdtempSync, rmSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import express from "express";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { runKeys } from "../../../cli/commands/keys.js";
import { ownPagesOnly } from "../../src/middleware/own-pages.js";
import { keysRouter } from "../../src/routes/keys.js";
import { listApiKeys, validateApiKey } from "../../src/services/api-key-service.js";

let server: Server;
let api: string;
let folder: string;
let printed: string;

beforeAll(async () => {
  const app = express();
  app.use(ownPagesOnly);
  app.use(express.json());
  app.use("/api/keys", keysRouter);
  server = app.listen(0, "127.0.0.1");
  await new Promise((ready) => server.once("listening", ready));
  api = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server.close();
});

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "adjutant-cli-keys-"));
  process.env["API_KEYS_PATH"] = join(folder, "api-keys.json");
  printed = "";
  const print = (...parts: unknown[]) => { printed += `${parts.join(" ")}\n`; };
  vi.spyOn(console, "log").mockImplementation(print);
  vi.spyOn(console, "error").mockImplementation(print);
});

afterEach(() => {
  delete process.env["API_KEYS_PATH"];
  rmSync(folder, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe("adjutant keys", () => {
  it("should make a key, show it once and say where to enter it", async () => {
    expect(await runKeys("create", "phone", { api })).toBe(0);

    const key = /adj_[0-9a-f]{64}/.exec(printed)?.[0] ?? "";
    expect(validateApiKey(key)).toBe(true);
    expect(printed).toContain("only shown now");
    expect(printed).toContain("iPhone app");
  });

  it("should list the keys without showing them", async () => {
    await runKeys("create", "phone", { api });
    const key = /adj_[0-9a-f]{64}/.exec(printed)?.[0] ?? "";
    printed = "";

    expect(await runKeys("list", undefined, { api })).toBe(0);

    expect(printed).toContain(listApiKeys()[0]!.hashPrefix);
    expect(printed).toContain("phone");
    expect(printed).not.toContain(key.slice(4));
  });

  it("should revoke a key", async () => {
    await runKeys("create", "phone", { api });
    const key = /adj_[0-9a-f]{64}/.exec(printed)?.[0] ?? "";

    expect(await runKeys("revoke", listApiKeys()[0]!.hashPrefix, { api })).toBe(0);

    expect(validateApiKey(key)).toBe(false);
  });

  it("should say so when there is no such key", async () => {
    expect(await runKeys("revoke", "0123abcd", { api })).toBe(1);
    expect(printed).toContain("No access key 0123abcd");
  });

  it("should say so when Adjutant doesn't answer", async () => {
    expect(await runKeys("list", undefined, { api: "http://127.0.0.1:1" })).toBe(1);
    expect(printed).toContain("Adjutant doesn't answer");
  });
});
