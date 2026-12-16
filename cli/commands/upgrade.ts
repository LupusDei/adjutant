/**
 * `adjutant upgrade` — Bring a project's connection to Adjutant up to date.
 *
 * Repairs .mcp.json, updates the Claude Code plugin, and removes what older versions left
 * behind.
 */

import { readdirSync, readFileSync, rmSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";

import {
  commandAvailable,
  fileExists,
  mcpJsonValid,
  parseJsonFile,
  writeJsonFile,
  getGlobalAdjutantDir,
} from "../lib/checks.js";
import { MCP_SERVER_ENTRY, OLD_PROJECT_ROOT } from "../lib/mcp-config.js";
import { installPlugin, updatePlugin } from "../lib/plugin.js";
import {
  printHeader,
  printCheck,
  printSummary,
  printSuccess,
  printError,
  type CheckResult,
} from "../lib/output.js";

/** Resolve the adjutant package root from this module's location. */
function getPackageRoot(): string {
  // dist/cli/commands/upgrade.js -> project root is 3 levels up
  return join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
}

/** How every version of the agent protocol began that older versions copied into projects. */
const OLD_PROTOCOL_START = "# Adjutant Agent Protocol";

/**
 * Remove the agent protocol that older versions wrote to `PRIME.md`. Nothing loads it any more,
 * but an agent looking around in the project could still follow it.
 *
 * @param dir - The `.adjutant` folder to clean up. It goes too if nothing else is in it.
 * @returns What happened, or null when there was no such file
 */
export function removeOldProtocol(dir: string, displayName: string): CheckResult | null {
  const path = join(dir, "PRIME.md");
  if (!fileExists(path)) return null;

  if (!readFileSync(path, "utf-8").startsWith(OLD_PROTOCOL_START)) {
    return { name: displayName, status: "skipped", message: "not written by Adjutant, left alone" };
  }

  rmSync(path);
  if (readdirSync(dir).length === 0) rmSync(dir, { recursive: true });
  return { name: displayName, status: "created", message: "removed, the text comes with Adjutant now" };
}

/** Check and upgrade .mcp.json. */
export function upgradeMcpJson(projectRoot: string): CheckResult {
  const { exists, hasAdjutant, malformed } = mcpJsonValid(projectRoot);
  const mcpPath = join(projectRoot, ".mcp.json");

  if (!exists) {
    writeJsonFile(mcpPath, { mcpServers: { adjutant: MCP_SERVER_ENTRY } });
    return { name: ".mcp.json", status: "created" };
  }

  if (malformed) {
    return { name: ".mcp.json", status: "fail", message: "invalid JSON — fix manually" };
  }

  if (!hasAdjutant) {
    const existing = parseJsonFile<Record<string, unknown>>(mcpPath) ?? {};
    const servers = (existing.mcpServers ?? {}) as Record<string, unknown>;
    servers.adjutant = MCP_SERVER_ENTRY;
    existing.mcpServers = servers;
    writeJsonFile(mcpPath, existing);
    return { name: ".mcp.json", status: "created", message: "added adjutant server entry" };
  }

  // Check if the adjutant config needs updating
  const existing = parseJsonFile<{ mcpServers?: { adjutant?: Record<string, unknown> } }>(mcpPath);
  const currentConfig = existing?.mcpServers?.adjutant;
  if (!currentConfig) {
    return { name: ".mcp.json", status: "pass", message: "up to date" };
  }

  const updates: string[] = [];

  // Add type field if missing
  if (!currentConfig.type) {
    currentConfig.type = MCP_SERVER_ENTRY.type;
    updates.push("type: http");
  }

  // Add the headers that are missing. A value someone set by hand stays, such as a fixed
  // agent name. What older versions wrote for the project folder is replaced.
  const headers = (currentConfig.headers ?? {}) as Record<string, string>;
  for (const [name, value] of Object.entries(MCP_SERVER_ENTRY.headers)) {
    if (headers[name] && headers[name] !== OLD_PROJECT_ROOT) continue;
    headers[name] = value;
    updates.push(`${name} header`);
  }
  currentConfig.headers = headers;

  // Ties the connection to its Claude session, so it isn't a second identity.
  if (!currentConfig.headersHelper) {
    currentConfig.headersHelper = MCP_SERVER_ENTRY.headersHelper;
    updates.push("headersHelper");
  }

  if (updates.length > 0) {
    writeJsonFile(mcpPath, existing);
    return { name: ".mcp.json", status: "created", message: `updated ${updates.join(", ")}` };
  }

  return { name: ".mcp.json", status: "pass", message: "up to date" };
}

export async function runUpgrade(): Promise<number> {
  const packageRoot = getPackageRoot();
  const pkg = JSON.parse(readFileSync(join(packageRoot, "package.json"), "utf-8"));
  const projectRoot = process.cwd();

  printHeader(`Adjutant Upgrade (v${pkg.version})`);
  const results: CheckResult[] = [];

  // 1. Clear out the copies of the agent protocol, here and in the home folder
  for (const result of [
    removeOldProtocol(join(projectRoot, ".adjutant"), ".adjutant/PRIME.md"),
    removeOldProtocol(getGlobalAdjutantDir(), "~/.adjutant/PRIME.md"),
  ]) {
    if (result) results.push(result);
  }

  // 2. Upgrade .mcp.json
  results.push(upgradeMcpJson(projectRoot));

  // 3. Make sure the plugin is there, and current
  results.push(...installPlugin(packageRoot, pkg.version));
  if (commandAvailable("claude")) results.push(updatePlugin());

  // Print results
  for (const r of results) {
    printCheck(r);
  }
  printSummary(results);

  const hasFail = results.some((r) => r.status === "fail");
  if (hasFail) {
    printError("\nUpgrade completed with errors.");
    return 1;
  }
  printSuccess(`\nAdjutant v${pkg.version} upgrade complete.`);
  return 0;
}
