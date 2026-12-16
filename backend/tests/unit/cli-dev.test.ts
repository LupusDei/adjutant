/** `adjutant` without a subcommand starts the servers. Here, stand-ins for `npm` and `launchctl`
 *  show what it would do, so that nothing really starts. */
import { execFile } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

const CLI = resolve(__dirname, "../../../bin/cli.js");

let bin: string;

function standIn(name: string, script: string): void {
  const file = join(bin, name);
  writeFileSync(file, `#!/bin/sh\n${script}\n`);
  chmodSync(file, 0o755);
}

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("expected a port");
  await new Promise((done) => server.close(done));
  return address.port;
}

async function start(...args: string[]): Promise<{ code: number; output: string }> {
  return new Promise((done) => {
    const env = { ...process.env, PATH: `${bin}:${process.env["PATH"] ?? ""}` };
    execFile(process.execPath, [CLI, "--no-tunnel", ...args], { env, timeout: 20_000 }, (error, stdout, stderr) => {
      done({ code: typeof error?.code === "number" ? error.code : 0, output: stdout + stderr });
    });
  });
}

describe("adjutant (start)", () => {
  beforeEach(() => {
    bin = mkdtempSync(join(tmpdir(), "adjutant-cli-dev-"));
    // Stays a moment, as a server would, so that both get to say something.
    standIn("npm", `touch "${bin}/started"; echo "$(basename "$PWD") $PORT $VITE_PORT $VITE_API_PORT"; sleep 1`);
    standIn("launchctl", "exit 1");
  });

  afterEach(() => {
    rmSync(bin, { recursive: true, force: true });
  });

  it("should start both servers on the ports that were asked for", async () => {
    const web = await freePort();
    const api = await freePort();

    const { output } = await start("--port", String(web), "--api-port", String(api));

    expect(output).toContain(`backend ${api} ${web} ${api}`);
    expect(output).toContain(`frontend ${api} ${web} ${api}`);
  });

  it("should start nothing when Adjutant is already running", async () => {
    standIn("launchctl", `echo '{ "PID" = 4242; };'`);

    const { code, output } = await start("--port", String(await freePort()), "--api-port", String(await freePort()));

    expect(code).toBe(1);
    expect(output).toContain("already running");
    expect(existsSync(join(bin, "started"))).toBe(false);
  });
});
