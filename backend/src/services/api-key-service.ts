/**
 * API Key Service
 *
 * Manages API keys for authenticating requests to the backend.
 * Keys are stored hashed (SHA-256) in a JSON file.
 */

import { createHash, randomBytes } from "crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "fs";
import { dirname, join } from "path";
import { homedir } from "os";
import { logInfo, logWarn } from "../utils/index.js";

interface StoredApiKey {
  /** SHA-256 hash of the API key */
  hash: string;
  /** Optional label to identify the key's purpose */
  label?: string;
  /** ISO timestamp when the key was created */
  createdAt: string;
}

interface ApiKeyStore {
  keys: StoredApiKey[];
}

/**
 * Get the path to the API keys file.
 * Defaults to ~/.adjutant/api-keys.json unless overridden by API_KEYS_PATH env var.
 */
function getKeysPath(): string {
  if (process.env["API_KEYS_PATH"]) return process.env["API_KEYS_PATH"];
  return join(homedir(), ".adjutant", "api-keys.json");
}

/**
 * Hash an API key using SHA-256.
 */
function hashKey(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

/**
 * Load the API key store from disk.
 */
function loadStore(): ApiKeyStore {
  const path = getKeysPath();
  if (!existsSync(path)) {
    return { keys: [] };
  }
  try {
    const data = readFileSync(path, "utf-8");
    return JSON.parse(data) as ApiKeyStore;
  } catch {
    logWarn("failed to parse API keys file, starting fresh", { path });
    return { keys: [] };
  }
}

/**
 * Save the API key store to disk.
 */
function saveStore(store: ApiKeyStore): void {
  const path = getKeysPath();
  const dir = dirname(path);
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
  writeFileSync(path, JSON.stringify(store, null, 2), { encoding: "utf-8", mode: 0o600 });
  // Only this user needs to read it. `mode` above only counts when the file is new.
  chmodSync(path, 0o600);
}

// The hashes are kept in memory, because every request through the gate checks a key.
let cachedHashes: Set<string> | null = null;
let cachedVersion = "";

/** Changes whenever the file does, so that a key revoked elsewhere stops working at once. */
function fileVersion(): string {
  const path = getKeysPath();
  try {
    const { mtimeMs, size } = statSync(path);
    return `${path}:${mtimeMs}:${size}`;
  } catch {
    return `${path}:none`;
  }
}

function getCachedHashes(): Set<string> {
  const version = fileVersion();
  if (cachedHashes === null || version !== cachedVersion) {
    const store = loadStore();
    cachedHashes = new Set(store.keys.map((k) => k.hash));
    cachedVersion = version;
  }
  return cachedHashes;
}

/**
 * Invalidate the cache (call after modifying keys).
 */
function invalidateCache(): void {
  cachedHashes = null;
}

// =============================================================================
// Public API
// =============================================================================

/** A key that has just been made. Its value is shown this once and never stored. */
export interface NewApiKey {
  key: string;
  /** What identifies it from now on: the start of its hash. */
  hashPrefix: string;
  label: string | undefined;
  createdAt: string;
}

/** Make a new API key and store its hash. */
export function createApiKey(label?: string): NewApiKey {
  const rawKey = `adj_${randomBytes(32).toString("hex")}`;
  const hash = hashKey(rawKey);

  const store = loadStore();
  const newKey: StoredApiKey = {
    hash,
    createdAt: new Date().toISOString(),
  };
  if (label !== undefined) {
    newKey.label = label;
  }
  store.keys.push(newKey);
  saveStore(store);
  invalidateCache();

  // Never the key itself, not even a part of it.
  logInfo("API key generated", { label, hashPrefix: hash.slice(0, 8) });
  return { key: rawKey, hashPrefix: hash.slice(0, 8), label, createdAt: newKey.createdAt };
}

/**
 * Generate a new API key and store it.
 * Returns the raw key (only shown once - not stored).
 */
export function generateApiKey(label?: string): string {
  return createApiKey(label).key;
}

/**
 * Validate an API key.
 * Returns true if the key is valid and registered.
 */
export function validateApiKey(key: string): boolean {
  if (!key) return false;
  const hash = hashKey(key);
  return getCachedHashes().has(hash);
}

/**
 * List all registered API keys (metadata only, not the keys themselves).
 */
export function listApiKeys(): { label: string | undefined; createdAt: string; hashPrefix: string }[] {
  const store = loadStore();
  return store.keys.map((k) => ({
    label: k.label,
    createdAt: k.createdAt,
    hashPrefix: k.hash.slice(0, 8),
  }));
}

/**
 * Revoke an API key by its hash prefix, as {@link listApiKeys} shows it. A prefix that is too
 * short, or fits more than one key, revokes nothing.
 */
export function revokeApiKey(hashPrefix: string): boolean {
  if (!/^[0-9a-f]{8,64}$/.test(hashPrefix)) return false;
  const store = loadStore();
  const matches = store.keys.filter((k) => k.hash.startsWith(hashPrefix));
  const [match] = matches;
  if (!match || matches.length > 1) {
    return false;
  }
  const idx = store.keys.indexOf(match);
  const removed = store.keys.splice(idx, 1)[0];
  saveStore(store);
  invalidateCache();

  logInfo("API key revoked", { label: removed?.label, hashPrefix });
  return true;
}

/**
 * Check if any API keys are configured.
 */
export function hasApiKeys(): boolean {
  return getCachedHashes().size > 0;
}
