/**
 * Asks a stand-in for Tailscale, which answers what `tailscale serve status --json` (1.102.2)
 * really says, with another name.
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { devicesAddress } from "../../src/services/tailscale-service.js";

const NAME = "my-mac.tail1234.ts.net";

/** What is served: the local address for each port. */
function serveStatus(served: Record<string, string>): string {
  return JSON.stringify({
    TCP: Object.fromEntries(Object.keys(served).map((port) => [port, { HTTPS: true }])),
    Web: Object.fromEntries(
      Object.entries(served).map(([port, address]) => [`${NAME}:${port}`, { Handlers: { "/": { Proxy: address } } }]),
    ),
  });
}

let folder: string;

function tailscaleSays(text: string, code = 0): void {
  writeFileSync(join(folder, "tailscale"), `#!/bin/sh\n[ "$*" = "serve status --json" ] && echo '${text}'\nexit ${code}\n`, { mode: 0o755 });
}

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "adjutant-tailscale-"));
  vi.stubEnv("PATH", `${folder}:/bin:/usr/bin`);
  vi.stubEnv("ADJUTANT_FRONTEND_PORT", undefined);
  vi.stubEnv("VITE_PORT", undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(folder, { recursive: true, force: true });
});

describe("the address for the user's own devices", () => {
  it("should be the one that leads to the web app", async () => {
    tailscaleSays(serveStatus({ "443": "http://127.0.0.1:8888", "8443": "http://127.0.0.1:4200" }));

    expect(await devicesAddress()).toBe(`https://${NAME}:8443`);
  });

  it("should leave out the usual port, as browsers do", async () => {
    tailscaleSays(serveStatus({ "443": "http://localhost:4200" }));

    expect(await devicesAddress()).toBe(`https://${NAME}`);
  });

  it("should be found when the web app has another port", async () => {
    tailscaleSays(serveStatus({ "8443": "http://127.0.0.1:4200", "10000": "http://127.0.0.1:4310" }));
    vi.stubEnv("VITE_PORT", "4310");

    expect(await devicesAddress()).toBe(`https://${NAME}:10000`);
  });

  it("should be missing as long as Tailscale only serves other programs, or nothing", async () => {
    tailscaleSays(serveStatus({ "443": "http://127.0.0.1:8888", "8443": "http://127.0.0.1:14200" }));
    expect(await devicesAddress()).toBeNull();

    tailscaleSays("{}");
    expect(await devicesAddress()).toBeNull();
  });

  it("should be missing without Tailscale, or while it is off", async () => {
    expect(await devicesAddress()).toBeNull();

    tailscaleSays("", 1);
    expect(await devicesAddress()).toBeNull();
  });
});
