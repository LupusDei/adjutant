/**
 * Gives every test file its own empty home folder.
 *
 * Adjutant keeps its database, API keys and uploads in ~/.adjutant, and the server running
 * on a developer's machine uses that same folder. Setup files run before the modules under
 * test are imported, so anything they derive from homedir() lands here instead.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll } from "vitest";

const home = mkdtempSync(join(tmpdir(), "adjutant-test-home-"));
process.env["HOME"] = home;

afterAll(() => {
  rmSync(home, { recursive: true, force: true });
});
