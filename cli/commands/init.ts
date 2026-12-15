/**
 * `adjutant init` — Bootstrap a fresh Adjutant installation.
 *
 * Creates .adjutant/PRIME.md, .mcp.json, registers Claude Code hooks,
 * checks dependencies, and initializes the SQLite database.
 *
 * Idempotent: safe to run multiple times.
 */

import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import { basename, dirname, join } from "path";
import { fileURLToPath } from "url";

import {
  fileExists,
  dirExists,
  mcpJsonValid,
  parseJsonFile,
  writeJsonFile,
  getAdjutantDbPath,
  getGlobalAdjutantDir,
} from "../lib/checks.js";
import { installPlugin } from "../lib/plugin.js";
import { installPersonaInjectHook } from "../lib/persona-inject.js";
import { QUALITY_FILES, loadTemplate } from "../lib/quality-templates.js";
import { printHeader, printCheck, printSummary, printSuccess, printError, type CheckResult } from "../lib/output.js";
import { PRIME_MD_CONTENT } from "../lib/prime.js";

interface InitOptions {
  force: boolean;
}

const MCP_CONFIG = {
  mcpServers: {
    adjutant: {
      type: "http",
      url: "http://localhost:4201/mcp",
      headers: {
        "X-Agent-Id": "${ADJUTANT_AGENT_ID:-unknown}",
        "X-Project-Root": "${ADJUTANT_PROJECT_ROOT:-}",
      },
    },
  },
};

function initAdjutantDir(projectRoot: string, force: boolean): CheckResult {
  const adjDir = join(projectRoot, ".adjutant");
  const primePath = join(adjDir, "PRIME.md");

  if (!dirExists(adjDir)) {
    mkdirSync(adjDir, { recursive: true });
  }

  if (fileExists(primePath) && !force) {
    return { name: ".adjutant/PRIME.md", status: "skipped", message: "already exists" };
  }

  writeFileSync(primePath, PRIME_MD_CONTENT, "utf-8");
  return { name: ".adjutant/PRIME.md", status: "created" };
}

function initGlobalPrime(force: boolean): CheckResult {
  const globalDir = getGlobalAdjutantDir();
  const primePath = join(globalDir, "PRIME.md");

  if (!dirExists(globalDir)) {
    mkdirSync(globalDir, { recursive: true });
  }

  if (fileExists(primePath) && !force) {
    return { name: "~/.adjutant/PRIME.md", status: "skipped", message: "already exists" };
  }

  writeFileSync(primePath, PRIME_MD_CONTENT, "utf-8");
  return { name: "~/.adjutant/PRIME.md", status: "created", message: "default global PRIME.md" };
}

function initMcpJson(projectRoot: string): CheckResult {
  const { exists, hasAdjutant, malformed } = mcpJsonValid(projectRoot);

  if (!exists) {
    writeJsonFile(join(projectRoot, ".mcp.json"), MCP_CONFIG);
    return { name: ".mcp.json", status: "created" };
  }

  if (malformed) {
    return { name: ".mcp.json", status: "fail", message: "file exists but contains invalid JSON — fix manually" };
  }

  if (hasAdjutant) {
    return { name: ".mcp.json", status: "skipped", message: "adjutant server already configured" };
  }

  // Exists but missing adjutant entry — merge without clobbering
  const mcpPath = join(projectRoot, ".mcp.json");
  const existing = parseJsonFile<Record<string, unknown>>(mcpPath) ?? {};
  const servers = (existing.mcpServers ?? {}) as Record<string, unknown>;
  servers.adjutant = MCP_CONFIG.mcpServers.adjutant;
  existing.mcpServers = servers;
  writeJsonFile(mcpPath, existing);

  return { name: ".mcp.json", status: "created", message: "merged adjutant into existing config" };
}

function checkDependencies(projectRoot: string): CheckResult[] {
  const results: CheckResult[] = [];

  const backendModules = dirExists(join(projectRoot, "backend", "node_modules"));
  const frontendModules = dirExists(join(projectRoot, "frontend", "node_modules"));

  if (backendModules && frontendModules) {
    results.push({ name: "Dependencies", status: "pass", message: "node_modules found" });
  } else {
    const missing: string[] = [];
    if (!backendModules) missing.push("backend");
    if (!frontendModules) missing.push("frontend");
    results.push({
      name: "Dependencies",
      status: "warn",
      message: `${missing.join(", ")} node_modules missing — run: npm run install:all`,
    });
  }

  return results;
}

function checkDatabase(): CheckResult {
  const dbPath = getAdjutantDbPath();
  if (fileExists(dbPath)) {
    return { name: "SQLite database", status: "pass", message: dbPath };
  }
  return {
    name: "SQLite database",
    status: "warn",
    message: "not found — created automatically on first npm run dev",
  };
}

/**
 * Scaffold quality-gate files (testing rules, code review, CI, etc.) into a project.
 *
 * Copies templates from cli/templates/quality/ to their destination paths.
 * Respects skipIfExists (e.g. ci.yml is never overwritten) and force flag.
 *
 * @param projectRoot - Absolute path to the project root directory
 * @param force - If true, overwrite existing files (except those with skipIfExists)
 * @returns Array of CheckResults describing what was created or skipped
 */
export function scaffoldQualityFiles(projectRoot: string, force: boolean): CheckResult[] {
  const results: CheckResult[] = [];

  for (const qf of QUALITY_FILES) {
    const fullPath = join(projectRoot, qf.destPath);

    if (qf.skipIfExists && fileExists(fullPath)) {
      results.push({ name: qf.destPath, status: "skipped", message: "existing CI config preserved" });
      continue;
    }

    if (fileExists(fullPath) && !force) {
      results.push({ name: qf.destPath, status: "skipped", message: "already exists" });
      continue;
    }

    mkdirSync(dirname(fullPath), { recursive: true });
    writeFileSync(fullPath, loadTemplate(qf.templateName), "utf-8");

    if (qf.executable) {
      chmodSync(fullPath, 0o755);
    }

    results.push({ name: qf.destPath, status: "created" });
  }

  return results;
}

// ── registerProject() — register the repo with the backend on init (adj-125) ──
//
// Before this, `adjutant init` only wrote local files and NEVER told the backend the
// project exists, so a freshly-init'd repo was invisible to the dashboard, agents, and
// MCP routing while init still reported success — a silent skip the Commander noticed
// before we did. This posts { path, name } to the backend's POST /api/projects (the same
// endpoint the manual `curl` workaround used), reading the backend origin from the very
// `.mcp.json` init just wrote (NOT hardcoded, so a customized port is honored).
//
// Contract:
//  - 201 → registered (created).
//  - 409 → already registered → treated as SUCCESS (idempotent re-init).
//  - any other status → fail (something is actually wrong).
//  - backend unreachable → WARN LOUDLY naming the exact manual curl — never a silent
//    skip. Exit stays 0: running `adjutant init` before starting the backend is a
//    legitimate ordering, and a hook/automation shouldn't hard-break on a down backend.
//    The loud warning (not the exit code) is what kills the original failure mode.
//
// External effects (the HTTP POST) are an injected seam so this is trivially testable.

/** POST a JSON body; resolves with the response status + parsed body, or throws on a
 *  network error (mirrors `fetch` semantics — a throw means "backend unreachable"). */
export type PostJsonFn = (
  url: string,
  body: unknown,
) => Promise<{ status: number; body: unknown }>;

export interface RegisterProjectDeps {
  /** Backend origin, e.g. "http://localhost:4201" (parsed from .mcp.json). */
  backendOrigin: string;
  /** Display name to register (defaults to the repo dir basename). */
  projectName: string;
  /** HTTP POST seam. */
  postJson: PostJsonFn;
}

/** Pull the new project id from either the ApiResponse envelope (`data.id`) or a raw `id`. */
function extractProjectId(body: unknown): string | undefined {
  if (!body || typeof body !== "object") return undefined;
  const b = body as { id?: unknown; data?: { id?: unknown } };
  const raw = b.data?.id ?? b.id;
  return raw === undefined || raw === null ? undefined : String(raw);
}

/** The manual fallback command, surfaced verbatim whenever auto-registration doesn't land. */
function manualRegisterHint(url: string, projectRoot: string, name: string): string {
  return (
    `register manually once the backend is up:\n` +
    `    curl -X POST ${url} -H 'Content-Type: application/json' ` +
    `-d '{"path":"${projectRoot}","name":"${name}"}'`
  );
}

/**
 * Register `projectRoot` with the backend. Pure orchestration over the injected
 * {@link RegisterProjectDeps.postJson} seam; returns a single {@link CheckResult}.
 */
export async function registerProject(
  projectRoot: string,
  deps: RegisterProjectDeps,
): Promise<CheckResult> {
  const url = `${deps.backendOrigin.replace(/\/$/, "")}/api/projects`;
  try {
    const res = await deps.postJson(url, { path: projectRoot, name: deps.projectName });
    if (res.status === 201) {
      // The endpoint returns the standard ApiResponse envelope `{ data: { id, ... } }`;
      // tolerate a raw `{ id }` too so this doesn't break if the shape is ever flattened.
      const id = extractProjectId(res.body);
      return {
        name: "Project registration",
        status: "created",
        message: `registered '${deps.projectName}'${id ? ` (${id})` : ""}`,
      };
    }
    if (res.status === 409) {
      return {
        name: "Project registration",
        status: "skipped",
        message: `'${deps.projectName}' already registered`,
      };
    }
    return {
      name: "Project registration",
      status: "fail",
      message: `backend ${url} returned ${res.status} — ${manualRegisterHint(url, projectRoot, deps.projectName)}`,
    };
  } catch {
    // Network error — backend not running. LOUD warn (never a silent skip), exit unaffected.
    return {
      name: "Project registration",
      status: "warn",
      message: `backend not reachable at ${deps.backendOrigin} — '${deps.projectName}' NOT registered; ${manualRegisterHint(url, projectRoot, deps.projectName)}`,
    };
  }
}

/** Extract the backend origin (scheme://host:port) from the project's .mcp.json. */
export function backendOriginFromMcpJson(projectRoot: string): string | null {
  const parsed = parseJsonFile<Record<string, unknown>>(join(projectRoot, ".mcp.json"));
  const servers = parsed?.mcpServers as Record<string, unknown> | undefined;
  const adjutant = servers?.adjutant as { url?: unknown } | undefined;
  if (!adjutant || typeof adjutant.url !== "string") return null;
  try {
    return new URL(adjutant.url).origin;
  } catch {
    return null;
  }
}

/** Real POST seam over global fetch, with a timeout so init never hangs on a wedged backend. */
async function realPostJson(url: string, body: unknown): Promise<{ status: number; body: unknown }> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    let parsed: unknown = null;
    try {
      parsed = await res.json();
    } catch {
      /* non-JSON body is fine; status is what we key on */
    }
    return { status: res.status, body: parsed };
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Build production {@link RegisterProjectDeps} and register `projectRoot`. Returns a
 * `warn` CheckResult (never null) when the backend origin can't be read from .mcp.json,
 * so a missing/garbled config still surfaces loudly rather than silently skipping.
 */
export async function runRealRegisterProject(projectRoot: string): Promise<CheckResult> {
  const backendOrigin = backendOriginFromMcpJson(projectRoot);
  if (!backendOrigin) {
    return {
      name: "Project registration",
      status: "warn",
      message: "could not determine backend URL from .mcp.json — project NOT registered",
    };
  }
  return registerProject(projectRoot, {
    backendOrigin,
    projectName: basename(projectRoot),
    postJson: realPostJson,
  });
}

export async function runInit(options: InitOptions): Promise<number> {
  printHeader("Adjutant Init");
  const projectRoot = process.cwd();
  const results: CheckResult[] = [];

  // Global default PRIME.md (~/.adjutant/PRIME.md)
  results.push(initGlobalPrime(options.force));

  // Local .adjutant/ dir + PRIME.md (repo-specific override)
  results.push(initAdjutantDir(projectRoot, options.force));

  // adj-013.2.3: .mcp.json creation/validation
  results.push(initMcpJson(projectRoot));

  // Plugin installation (symlink, registry, enable, legacy hook cleanup)
  // Resolve adjutant project root from this module's location (not cwd)
  // dist/cli/commands/init.js -> project root is 3 levels up
  const adjutantRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
  const pkg = JSON.parse(readFileSync(join(adjutantRoot, "package.json"), "utf-8"));
  results.push(...installPlugin(adjutantRoot, pkg.version));

  // adj-j0jpz: make the project persona-ready — copy the persona-inject hook script in and
  // register it under the "" and "compact" SessionStart matchers so a spawned agent's
  // persona is re-injected after compaction, even outside the adjutant repo. Idempotent.
  results.push(installPersonaInjectHook(projectRoot, adjutantRoot));

  // Adjutant-project-specific checks (only when running inside the adjutant repo)
  const isAdjutantProject = fileExists(join(projectRoot, "package.json")) &&
    JSON.parse(readFileSync(join(projectRoot, "package.json"), "utf-8")).name === "adjutant";
  if (isAdjutantProject) {
    results.push(...checkDependencies(projectRoot));
    results.push(checkDatabase());
  }

  // Quality-gate files (testing rules, code review, CI, etc.)
  results.push(...scaffoldQualityFiles(projectRoot, options.force));

  // adj-125: register the project with the backend so a freshly-init'd repo appears in
  // the dashboard / agents / MCP routing without a manual step. Runs after .mcp.json is
  // written (it sources the backend origin from there). A down backend WARNS loudly.
  const registration = await runRealRegisterProject(projectRoot);
  results.push(registration);

  for (const r of results) {
    printCheck(r);
  }
  printSummary(results);

  // Make a non-registration LOUD: the original bug (adj-125) was that init reported
  // success while silently skipping registration, so the Commander had no signal. A
  // warn/fail here gets an explicit, unmissable banner naming the manual fallback.
  if (registration.status === "warn" || registration.status === "fail") {
    printError(`\n⚠ Project NOT registered with the backend.\n  ${registration.message}`);
  }

  const hasFail = results.some((r) => r.status === "fail");
  if (hasFail) {
    printError("\nAdjutant init completed with errors.");
    return 1;
  }
  printSuccess("\nAdjutant init complete.");
  return 0;
}
