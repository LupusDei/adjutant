/** The keys, in a file of their own for each test, as the server keeps them in ~/.adjutant. */
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { logInfo } from "../../src/utils/index.js";
import { generateApiKey, hasApiKeys, listApiKeys, revokeApiKey, validateApiKey } from "../../src/services/api-key-service.js";

vi.mock("../../src/utils/index.js", () => ({ logInfo: vi.fn(), logWarn: vi.fn() }));

let folder: string;
let file: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "adjutant-keys-"));
  file = join(folder, "nested", "api-keys.json");
  process.env["API_KEYS_PATH"] = file;
});

afterEach(() => {
  delete process.env["API_KEYS_PATH"];
  rmSync(folder, { recursive: true, force: true });
  vi.clearAllMocks();
});

describe("api-key-service", () => {
  it("should make keys that work, and keep only their hashes", () => {
    const key = generateApiKey("phone");

    expect(key).toMatch(/^adj_[a-f0-9]{64}$/);
    expect(validateApiKey(key)).toBe(true);
    expect(readFileSync(file, "utf-8")).not.toContain(key.slice(4));
    expect(listApiKeys()).toEqual([{ label: "phone", createdAt: expect.any(String), hashPrefix: expect.stringMatching(/^[a-f0-9]{8}$/) }]);
  });

  it("should let only this user read the file", () => {
    generateApiKey();

    expect(statSync(file).mode & 0o777).toBe(0o600);
  });

  it("should not write the key, or a part of it, into the log", () => {
    const key = generateApiKey("phone");

    const logged = JSON.stringify(vi.mocked(logInfo).mock.calls);
    expect(logged).not.toContain(key.slice(4, 12));
    expect(logged).not.toContain(key.slice(-8));
  });

  it("should refuse keys it doesn't know", () => {
    generateApiKey();

    expect(validateApiKey("adj_" + "0".repeat(64))).toBe(false);
    expect(validateApiKey("")).toBe(false);
  });

  it("should know whether there are keys at all", () => {
    expect(hasApiKeys()).toBe(false);

    generateApiKey();

    expect(hasApiKeys()).toBe(true);
  });

  it("should stop accepting a key at once when it is revoked", () => {
    const key = generateApiKey("phone");
    const kept = generateApiKey("laptop");
    const [phone] = listApiKeys();

    expect(revokeApiKey(phone!.hashPrefix)).toBe(true);

    expect(validateApiKey(key)).toBe(false);
    expect(validateApiKey(kept)).toBe(true);
    expect(listApiKeys().map(({ label }) => label)).toEqual(["laptop"]);
  });

  it("should also notice when another program changes the file", () => {
    const key = generateApiKey();
    expect(validateApiKey(key)).toBe(true);

    writeFileSync(file, JSON.stringify({ keys: [] }));

    expect(validateApiKey(key)).toBe(false);
  });

  it("should revoke nothing for a prefix that is too short or not a hash", () => {
    generateApiKey();

    for (const prefix of ["", "a", "abc", "zzzzzzzz", ".*"]) {
      expect(revokeApiKey(prefix), prefix).toBe(false);
    }
    expect(listApiKeys()).toHaveLength(1);
  });
});
