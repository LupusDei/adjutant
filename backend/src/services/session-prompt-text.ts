/**
 * The words Adjutant shows for what a Claude Code session asks: what a tool call would do, and
 * what each "always allow" choice means. Also the key that recognizes a tool call again.
 *
 * Tool inputs can hold secrets (a token in a curl command, a password in a connection string), and
 * these texts are stored, shown on other devices and sent as push notifications. So they are
 * shortened, and what looks like a secret is blanked out.
 */

import { createHash } from "node:crypto";

const SUMMARY_LENGTH = 300;
const DESCRIPTION_LENGTH = 200;
const BLANK = "•••";

/** What looks like a secret, and the part of it to keep. */
const SECRETS: [RegExp, string][] = [
  // Authorization: Bearer xyz, Basic xyz
  [/\b(Bearer|Basic|Token)\s+[A-Za-z0-9._~+/=-]{8,}/gi, `$1 ${BLANK}`],
  // password=…, api_key: …, SECRET="…", X-Api-Key: …
  [
    /\b([A-Za-z_-]*(?:passw(?:or)?d|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|credential|auth)[A-Za-z_-]*)(["']?\s*[=:]\s*)(?!(?:Bearer|Basic|Token)\s)("[^"]*"|'[^']*'|[^\s"'&;|,}]+)/gi,
    `$1$2${BLANK}`,
  ],
  // --token …, --password …
  [
    /(--?[A-Za-z_-]*(?:passw(?:or)?d|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|credential)[A-Za-z_-]*)(\s+)("[^"]*"|'[^']*'|[^\s"'&;|]+)/gi,
    `$1$2${BLANK}`,
  ],
  // user:password@ in a URL
  [/(\/\/[^/\s:@]+):[^@\s/]+@/g, `$1:${BLANK}@`],
  // Keys with a well-known shape
  [/\b(sk|pk|rk|ghp|gho|ghs|github_pat|xox[abpr]|AKIA)[-_][A-Za-z0-9_-]{8,}/g, BLANK],
  [/\bAKIA[A-Z0-9]{12,}/g, BLANK],
  [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]+/g, BLANK],
];

/** Blank out what looks like a secret. */
export function redact(text: string): string {
  return SECRETS.reduce((result, [pattern, replacement]) => result.replace(pattern, replacement), text);
}

function shorten(text: string, length: number): string {
  const flat = text.trim();
  return flat.length > length ? `${flat.slice(0, length - 1)}…` : flat;
}

function str(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value : undefined;
}

/** The input field that says most about a call of each built-in tool. */
const MAIN_FIELD: Record<string, string[]> = {
  Bash: ["command"],
  PowerShell: ["command"],
  Edit: ["file_path"],
  MultiEdit: ["file_path"],
  Write: ["file_path"],
  Read: ["file_path"],
  NotebookEdit: ["notebook_path"],
  WebFetch: ["url"],
  WebSearch: ["query"],
  Glob: ["pattern"],
  Grep: ["pattern"],
  Task: ["description", "prompt"],
  Agent: ["description", "prompt"],
  Skill: ["skill", "command"],
};

/** What a tool call would do, in one short line without secrets. */
export function summarize(toolName: string, input: Record<string, unknown>): string {
  for (const field of MAIN_FIELD[toolName] ?? []) {
    const value = str(input[field]);
    if (value !== undefined) return shorten(redact(value), SUMMARY_LENGTH);
  }
  // Another tool, such as one from an MCP server: its input as it is, shortened.
  const json = JSON.stringify(input);
  return shorten(redact(json === "{}" ? toolName : json), SUMMARY_LENGTH);
}

/** What Claude says a call is for, if it says so. */
export function describe(input: Record<string, unknown>): string | null {
  const text = str(input["description"]);
  return text !== undefined ? shorten(redact(text), DESCRIPTION_LENGTH) : null;
}

/** "mcp__github__get_issue" → "github: get_issue". Built-in tools keep their name. */
export function toolLabel(toolName: string): string {
  const match = /^mcp__(.+?)__(.+)$/.exec(toolName);
  return match ? `${match[1]}: ${match[2]}` : toolName;
}

/** The same JSON for the same value, whatever order its keys came in. */
function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b));
    return `{${entries.map(([key, inner]) => `${JSON.stringify(key)}:${stable(inner)}`).join(",")}}`;
  }
  return JSON.stringify(value === undefined ? null : value);
}

/**
 * A key for a tool call, the same for the request and for the PostToolUse report of the same call.
 * The report of an answered question carries the answers too, so they are left out.
 */
export function inputKey(toolName: string, input: Record<string, unknown>): string {
  const { answers: _answers, ...rest } = input;
  return createHash("sha256").update(`${toolName}\n${stable(rest)}`).digest("hex");
}

/** One entry of `permission_suggestions` (code.claude.com/docs/en/hooks: permission update entries). */
export interface PermissionUpdate {
  type: string;
  destination?: string;
  behavior?: string;
  mode?: string;
  rules?: { toolName: string; ruleContent?: string }[];
  directories?: string[];
}

const WHERE: Record<string, string> = {
  session: " for this session",
  localSettings: " in this project, for you",
  projectSettings: " in this project",
  userSettings: " in all projects",
};

const MODES: Record<string, string> = {
  acceptEdits: "Accept edits from now on",
  auto: "Switch to auto mode",
  plan: "Switch to plan mode",
  default: "Ask every time from now on",
  manual: "Ask every time from now on",
  dontAsk: "Stop asking, and deny what isn't allowed",
  bypassPermissions: "Stop asking for anything",
};

function rule({ toolName, ruleContent }: { toolName: string; ruleContent?: string }): string {
  return ruleContent !== undefined && ruleContent !== "" ? `${toolName}(${ruleContent})` : toolName;
}

/** The button text for an "always" choice that Claude Code suggested. */
export function suggestionLabel(update: PermissionUpdate): string {
  const where = WHERE[update.destination ?? ""] ?? "";
  const rules = redact((update.rules ?? []).map(rule).join(", "));
  const directories = (update.directories ?? []).join(", ");
  switch (update.type) {
    case "addRules": {
      const verb = update.behavior === "deny" ? "Always deny" : update.behavior === "ask" ? "Always ask for" : "Always allow";
      return `${verb} ${rules}${where}`;
    }
    case "replaceRules":
      return `Replace the ${update.behavior ?? "allow"} rules with ${rules}${where}`;
    case "removeRules":
      return `Remove the ${update.behavior ?? "allow"} rule ${rules}${where}`;
    case "addDirectories":
      return `Always allow access to ${directories}${where}`;
    case "removeDirectories":
      return `Remove access to ${directories}${where}`;
    case "setMode":
      return MODES[update.mode ?? ""] ?? `Switch to ${update.mode ?? "another"} mode`;
    default:
      return `Allow, and apply "${update.type}"${where}`;
  }
}
