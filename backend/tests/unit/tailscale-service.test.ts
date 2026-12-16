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
  vi.stubEnv("ADJUTANT_GATE_PORT", undefined);
  vi.stubEnv("PORT", undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(folder, { recursive: true, force: true });
});

describe("the address for the user's own devices", () => {
  it("should be the one that leads to the gate, which asks for a key", async () => {
    tailscaleSays(serveStatus({ "443": "http://127.0.0.1:8888", "8443": "http://127.0.0.1:4203" }));

    expect(await devicesAddress()).toEqual({ url: `https://${NAME}:8443`, viaGate: true });
  });

  it("should say so when it still leads straight to the web app, where nobody asks for a key", async () => {
    tailscaleSays(serveStatus({ "443": "http://127.0.0.1:8888", "8443": "http://127.0.0.1:4200" }));

    expect(await devicesAddress()).toEqual({ url: `https://${NAME}:8443`, viaGate: false });
  });

  it("should leave out the usual port, as browsers do", async () => {
    tailscaleSays(serveStatus({ "443": "http://localhost:4203" }));

    expect(await devicesAddress()).toEqual({ url: `https://${NAME}`, viaGate: true });
  });

  it("should be found when Adjutant has other ports", async () => {
    tailscaleSays(serveStatus({ "8443": "http://127.0.0.1:4203", "10000": "http://127.0.0.1:4333" }));
    vi.stubEnv("PORT", "4331");

    expect(await devicesAddress()).toEqual({ url: `https://${NAME}:10000`, viaGate: true });
  });

  it("should be missing as long as Tailscale only serves other programs, or nothing", async () => {
    tailscaleSays(serveStatus({ "443": "http://127.0.0.1:8888", "8443": "http://127.0.0.1:14203" }));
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
