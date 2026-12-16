/**
 * Tests for workspace resolution, against real directories on disk.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { basename, dirname, join } from "path";
import { fileURLToPath } from "url";

import { loadWorkspaceConfig, resolveWorkspaceRoot } from "../../src/services/workspace.js";

/** The repository these tests belong to. */
const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "adjutant-workspace-"));
  vi.stubEnv("ADJUTANT_PROJECT_ROOT", dir);
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

describe("resolveWorkspaceRoot", () => {
  it("should use ADJUTANT_PROJECT_ROOT when it exists", () => {
    expect(resolveWorkspaceRoot()).toBe(dir);
  });

  it("should fall back to the repository when it points nowhere", () => {
    vi.stubEnv("ADJUTANT_PROJECT_ROOT", join(dir, "missing"));

    expect(resolveWorkspaceRoot()).toBe(REPO);
  });

  // Regression: the server is started from `backend/`, which made it register a project
  // called "backend" and run agents in there.
  it("should fall back to the repository when it is not set, not to the folder the server started in", () => {
    vi.stubEnv("ADJUTANT_PROJECT_ROOT", "");

    expect(process.cwd()).toBe(join(REPO, "backend"));
    expect(resolveWorkspaceRoot()).toBe(REPO);
  });
});

describe("loadWorkspaceConfig", () => {
  it("should read adjutant.config.json from the workspace root", async () => {
    writeFileSync(join(dir, "adjutant.config.json"), JSON.stringify({ name: "HQ", owner: { name: "Jim" } }));

    expect(await loadWorkspaceConfig()).toEqual({ name: "HQ", owner: { name: "Jim" } });
  });

  it("should fall back to the directory and user names when there is no config", async () => {
    vi.stubEnv("USER", "jim");

    expect(await loadWorkspaceConfig()).toEqual({ name: basename(dir), owner: { name: "jim", email: "" } });
  });

  it("should fall back when the config is not valid JSON", async () => {
    writeFileSync(join(dir, "adjutant.config.json"), "{ nope");

    expect((await loadWorkspaceConfig()).name).toBe(basename(dir));
  });
});
