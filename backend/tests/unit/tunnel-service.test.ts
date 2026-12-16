/**
 * The tunnel is started for real, with a stand-in for ngrok that writes down what it was asked.
 */
import { createServer, type Server } from "node:http";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getStatus, publicPagesPort, startTunnel, stopTunnel, tunnelAddress } from "../../src/services/tunnel-service.js";

let folder: string;
let pages: Server;
let pagesPort: number;

/** What ngrok's own address on this computer says: one tunnel for each port in the list. */
let tunnels: { url: string; port: number }[];

const asked = (): string[] => readFileSync(join(folder, "asked"), "utf8").trim().split("\n");

beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), "adjutant-tunnel-"));
  tunnels = [];
  pages = createServer((_req, res) => { res.end('{"status":"ok","serves":"published pages"}'); });
  await new Promise<void>((ready) => pages.listen(0, "127.0.0.1", ready));
  pagesPort = (pages.address() as AddressInfo).port;

  writeFileSync(join(folder, "ngrok"), `#!/bin/sh\nprintf '%s\\n' "$@" > "${folder}/asked"\nexec sleep 60\n`, { mode: 0o755 });
  vi.stubEnv("PATH", `${folder}:${process.env["PATH"] ?? ""}`);
  vi.stubEnv("ADJUTANT_PUBLIC_PORT", String(pagesPort));
  vi.stubEnv("DOTENV_CONFIG_PATH", "/dev/null");
  vi.stubEnv("NGROK_DOMAIN", undefined);
  vi.stubEnv("NGROK_AUTH", undefined);

  vi.stubGlobal("fetch", () => {
    if (existsSync(join(folder, "asked"))) tunnels = [{ url: "https://mine.ngrok.app", port: pagesPort }, ...tunnels];
    if (tunnels.length === 0) return Promise.reject(new Error("ECONNREFUSED"));
    const list = tunnels.map(({ url, port }) => ({ public_url: url, proto: "https", config: { addr: `http://127.0.0.1:${port}` } }));
    return Promise.resolve(new Response(JSON.stringify({ tunnels: list })));
  });
});

afterEach(async () => {
  await stopTunnel();
  pages.close();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  rmSync(folder, { recursive: true, force: true });
});

describe("the tunnel", () => {
  it("should lead to the published pages and nothing else", async () => {
    const result = await startTunnel();

    expect(result.data).toEqual({ state: "running", publicUrl: "https://mine.ngrok.app", startedHere: true });
    expect(asked()).toEqual(["http", `127.0.0.1:${pagesPort}`]);
  });

  it("should have the address and the password from the settings", async () => {
    vi.stubEnv("NGROK_DOMAIN", "https://shop.ngrok.app/");
    vi.stubEnv("NGROK_AUTH", "friend:of the shop");
    await startTunnel();

    expect(asked()).toEqual([
      "http", "--url=https://shop.ngrok.app", "--basic-auth=friend:of the shop", `127.0.0.1:${pagesPort}`,
    ]);
  });

  it("should not take a tunnel that leads somewhere else for its own", async () => {
    tunnels = [{ url: "https://another-project.ngrok.app", port: 3000 }];

    expect(await getStatus()).toEqual({ state: "stopped", startedHere: false });
    expect(await tunnelAddress()).toBeNull();
  });

  it("should say when it was started elsewhere, and leave it alone", async () => {
    tunnels = [{ url: "https://shop.ngrok.app", port: pagesPort }];

    expect(await getStatus()).toEqual({ state: "running", publicUrl: "https://shop.ngrok.app", startedHere: false });
    expect((await stopTunnel()).error?.code).toBe("NOT_STARTED_HERE");
    expect((await startTunnel()).error?.code).toBe("ALREADY_RUNNING");
  });

  it("should stop", async () => {
    await startTunnel();
    rmSync(join(folder, "asked"));
    tunnels = [];

    expect((await stopTunnel()).data).toEqual({ state: "stopped", startedHere: false });
    expect((await stopTunnel()).error?.code).toBe("ALREADY_STOPPED");
  });

  it("should say why it didn't start", async () => {
    writeFileSync(join(folder, "ngrok"), "#!/bin/sh\necho 'ERR_NGROK_4018: not logged in' >&2\nexit 1\n", { mode: 0o755 });
    const result = await startTunnel();

    expect(result.success).toBe(false);
    expect(result.error?.message).toContain("not logged in");
  });
});

describe("the port of the published pages", () => {
  it("should be the one after that of the API", () => {
    vi.stubEnv("ADJUTANT_PUBLIC_PORT", undefined);
    vi.stubEnv("PORT", undefined);
    expect(publicPagesPort()).toBe(4202);

    vi.stubEnv("PORT", "5001");
    expect(publicPagesPort()).toBe(5002);
  });
});
