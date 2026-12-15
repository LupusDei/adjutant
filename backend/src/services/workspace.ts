/**
 * Where this Adjutant installation lives, and what it calls itself.
 *
 * @module services/workspace
 */

import { existsSync } from "fs";
import { readFile } from "fs/promises";
import { basename, join, resolve } from "path";

/** Contents of the optional `adjutant.config.json` at the workspace root. */
export interface WorkspaceConfig {
  name?: string;
  owner?: {
    name?: string;
    email?: string;
    username?: string;
  };
}

/** The workspace root: `ADJUTANT_PROJECT_ROOT` when it points somewhere real, else the cwd. */
export function resolveWorkspaceRoot(): string {
  const envRoot = process.env["ADJUTANT_PROJECT_ROOT"];
  return envRoot && existsSync(envRoot) ? resolve(envRoot) : process.cwd();
}

/** Load `adjutant.config.json`, falling back to the directory and OS user names. */
export async function loadWorkspaceConfig(): Promise<WorkspaceConfig> {
  const root = resolveWorkspaceRoot();
  try {
    const raw = await readFile(join(root, "adjutant.config.json"), "utf8");
    return JSON.parse(raw) as WorkspaceConfig;
  } catch {
    return {
      name: basename(root),
      owner: { name: process.env["USER"] ?? "User", email: "" },
    };
  }
}
