/**
 * Where this Adjutant installation lives, and what it calls itself.
 *
 * @module services/workspace
 */

import { existsSync } from "fs";
import { readFile } from "fs/promises";
import { basename, dirname, join, resolve } from "path";
import { fileURLToPath } from "url";

/** The repository, or the installed package: three levels up from both `src/` and `dist/`. */
const INSTALLATION = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

/** Contents of the optional `adjutant.config.json` at the workspace root. */
export interface WorkspaceConfig {
  name?: string;
  owner?: {
    name?: string;
    email?: string;
    username?: string;
  };
}

/**
 * The workspace root: `ADJUTANT_PROJECT_ROOT` when it points somewhere real, else the folder
 * Adjutant is installed in. The cwd doesn't tell, because the server is started from `backend/`.
 */
export function resolveWorkspaceRoot(): string {
  const envRoot = process.env["ADJUTANT_PROJECT_ROOT"];
  return envRoot && existsSync(envRoot) ? resolve(envRoot) : INSTALLATION;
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
