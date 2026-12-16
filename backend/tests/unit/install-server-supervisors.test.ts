/** Has the installer write its files into an empty home folder, without starting anything. */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

const SCRIPT = fileURLToPath(new URL("../../../scripts/install-server-supervisors.sh", import.meta.url));

let home: string;
let checkout: string;

/** @param settings what is in backend/.env */
function install(settings: string): void {
  writeFileSync(join(checkout, "backend", ".env"), settings);
  const env = { HOME: home, PATH: "/usr/bin:/bin", ADJUTANT_APP_DIR: checkout };
  execFileSync("bash", [SCRIPT, "--files-only"], { env, stdio: "pipe" });
}

const jobs = (): string[] => readdirSync(join(home, "Library", "LaunchAgents")).sort();
const job = (name: string): string => readFileSync(join(home, "Library", "LaunchAgents", `com.adjutant.${name}.plist`), "utf8");

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "adjutant-supervisors-"));
  checkout = join(home, "adjutant");
  mkdirSync(join(checkout, "backend"), { recursive: true });
});

afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

describe("the jobs that keep Adjutant running", () => {
  it("should include a tunnel to the published pages when there is an address for it", () => {
    install('PORT=4201\nNGROK_DOMAIN="shop.ngrok.app"\n');

    expect(jobs()).toEqual(["backend", "frontend", "ngrok", "server-heal"].map((name) => `com.adjutant.${name}.plist`));
    expect(job("ngrok")).toContain(`<string>${checkout}/scripts/tunnel.sh</string>`);
    expect(job("server-heal")).toContain("<string>https://shop.ngrok.app</string>");
  });

  it("should do without a tunnel otherwise", () => {
    install("PORT=4201\nNGROK_DOMAIN=\n");

    expect(jobs()).toEqual(["backend", "frontend", "server-heal"].map((name) => `com.adjutant.${name}.plist`));
    expect(job("server-heal")).toContain("<key>ADJUTANT_NGROK_URL</key><string></string>");
  });

  it("should not have the check restart a tunnel with a password, which keeps the check out too", () => {
    install("NGROK_DOMAIN=shop.ngrok.app\nNGROK_AUTH=friend:secret\n");

    expect(jobs()).toContain("com.adjutant.ngrok.plist");
    expect(job("server-heal")).toContain("<key>ADJUTANT_NGROK_URL</key><string></string>");
  });

  it("should run the web app and the API from the checkout", () => {
    install("");

    for (const name of ["backend", "frontend"]) {
      expect(job(name)).toContain(`<string>${home}/.adjutant/adjutant-${name}.sh</string>`);
      expect(job(name)).toContain(`<key>ADJUTANT_APP_DIR</key><string>${checkout}</string>`);
      expect(existsSync(join(home, ".adjutant", `adjutant-${name}.sh`))).toBe(true);
    }
  });
});
