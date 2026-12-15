/**
 * Tests for workspace resolution, against real directories on disk.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { basename, join } from "path";

import { loadWorkspaceConfig, resolveWorkspaceRoot } from "../../src/services/workspace.js";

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

  it("should fall back to the working directory when it points nowhere", () => {
    vi.stubEnv("ADJUTANT_PROJECT_ROOT", join(dir, "missing"));

    expect(resolveWorkspaceRoot()).toBe(process.cwd());
  });

  it("should fall back to the working directory when it is not set", () => {
    vi.stubEnv("ADJUTANT_PROJECT_ROOT", "");

    expect(resolveWorkspaceRoot()).toBe(process.cwd());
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
