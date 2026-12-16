/** Starts the real server, in a home folder of its own. */
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type AddressInfo, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

const BACKEND = fileURLToPath(new URL("../..", import.meta.url));

let home: string;
let other: Server;

beforeAll(async () => {
  home = mkdtempSync(join(tmpdir(), "adjutant-start-"));
  other = createServer();
  await new Promise<void>((ready) => other.listen(0, "127.0.0.1", ready));
});

afterAll(() => {
  other.close();
  rmSync(home, { recursive: true, force: true });
});

describe("the server", () => {
  it("should end when its port is taken, instead of running a second time on the same data", async () => {
    const { port } = other.address() as AddressInfo;
    const server = spawn(process.execPath, ["--import", "tsx", "src/index.ts"], {
      cwd: BACKEND,
      env: {
        HOME: home,
        PATH: "/usr/bin:/bin",
        PORT: String(port),
        DOTENV_CONFIG_PATH: "/dev/null",
        ADJUTANT_PROJECT_ROOT: home,
        ADJUTANT_COORDINATOR: "off",
      },
    });
    let output = "";
    server.stdout.on("data", (text: Buffer) => { output += text.toString(); });
    server.stderr.on("data", (text: Buffer) => { output += text.toString(); });
    const tooLong = setTimeout(() => server.kill(), 20_000);
    const code = await new Promise((done) => server.once("exit", done));
    clearTimeout(tooLong);

    expect(code, output).toBe(1);
    expect(output).toContain("EADDRINUSE");
    expect(output).not.toContain("Adjutant Core initialized");
  }, 30_000);
});
