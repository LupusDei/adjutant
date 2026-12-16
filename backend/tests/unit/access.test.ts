/**
 * Who is asking: this computer, or another device through Tailscale or the gate. The headers are
 * the ones that `tailscale serve` really adds.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { hasValidKey, isFromAnotherDevice, KEY_COOKIE } from "../../src/services/access.js";
import { generateApiKey } from "../../src/services/api-key-service.js";

/** What Tailscale sends along with a request from the user's phone. */
const FROM_TAILSCALE = {
  host: "my-mac.tail1234.ts.net:8443",
  "x-forwarded-for": "100.101.102.103",
  "x-forwarded-proto": "https",
  "tailscale-user-login": "someone@example.com",
};

let folder: string;
let key: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "adjutant-access-"));
  process.env["API_KEYS_PATH"] = join(folder, "api-keys.json");
  key = generateApiKey("phone");
});

afterEach(() => {
  delete process.env["API_KEYS_PATH"];
  rmSync(folder, { recursive: true, force: true });
});

describe("isFromAnotherDevice", () => {
  it("should take what Tailscale or the gate passes on for another device", () => {
    expect(isFromAnotherDevice(FROM_TAILSCALE)).toBe(true);
    expect(isFromAnotherDevice({ host: "localhost:4200", "x-forwarded-for": "127.0.0.1" })).toBe(true);
    expect(isFromAnotherDevice({ host: "localhost:4200", forwarded: "for=100.101.102.103" })).toBe(true);
    expect(isFromAnotherDevice({ host: "localhost:4200", "tailscale-funnel-request": "?1" })).toBe(true);
  });

  it("should take the rest for this computer: the browser here, the agents and the command line", () => {
    expect(isFromAnotherDevice({ host: "localhost:4200", origin: "http://localhost:4200" })).toBe(false);
    expect(isFromAnotherDevice({ host: "127.0.0.1:4201" })).toBe(false);
  });
});

describe("hasValidKey", () => {
  it("should accept the key as the iPhone app sends it, and as the browser does in its cookie", () => {
    expect(hasValidKey({ authorization: `Bearer ${key}` })).toBe(true);
    expect(hasValidKey({ cookie: `theme=pipboy; ${KEY_COOKIE}=${key}; other=1` })).toBe(true);
  });

  it("should be enough that one of them is right, so an old key in the web app does no harm", () => {
    expect(hasValidKey({ authorization: "Bearer adj_old", cookie: `${KEY_COOKIE}=${key}` })).toBe(true);
  });

  it("should refuse a wrong key, and no key", () => {
    expect(hasValidKey({ authorization: "Bearer adj_wrong" })).toBe(false);
    expect(hasValidKey({ cookie: `${KEY_COOKIE}=adj_wrong` })).toBe(false);
    expect(hasValidKey({ authorization: `Basic ${key}` })).toBe(false);
    expect(hasValidKey({ cookie: `not_${KEY_COOKIE}=${key}` })).toBe(false);
    expect(hasValidKey({})).toBe(false);
  });
});
