/**
 * Starts and stops Claude Code sessions for the user, from the web app or the phone.
 *
 * A session runs `claude --remote-control` in the project's folder, in a tmux session on a tmux
 * server of Adjutant's own (`tmux -L adjutant`), so that it never mixes with the user's tmux
 * sessions. Nothing is typed into that window and nothing is read from it, with one exception
 * below: the session reports through the plugin's hooks like any other, gets its messages that
 * way, and can be opened in the Claude app through Remote Control.
 *
 * **Starting** runs programs on this computer, so the route is only for this computer and devices
 * with an access key, and nothing from the request reaches a shell: the project's folder comes from
 * the database, and every program is run with an array of arguments. The persona's prompt goes to
 * Claude in a file (`--append-system-prompt-file`), not on the command line.
 *
 * **Waiting for it.** A session that starts well reports within seconds (SessionStart). One that
 * doesn't is stuck at a question Claude Code asks once: whether to turn on Remote Control, whether
 * the folder can be trusted, whether bypass mode is accepted, or a login. Only then is the window
 * read, to tell which, and the session is ended and the user told in plain words what to do once.
 *
 * Every session Adjutant starts is told its name (`ADJUTANT_AGENT_ID`) and its launch
 * (`ADJUTANT_LAUNCH_ID`), which the hooks pass on.
 */

import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { accessSync, constants, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";

import { getClaudeSessionService, type ClaudeSession, type ClaudeSessionService } from "./claude-session-service.js";
import { makeUpName } from "./mcp-identity.js";
import type { PersonaService } from "./persona-service.js";
import type { LaunchRecord, PermissionMode, SessionLaunchStore } from "./session-launch-store.js";
import type { SessionPersonas } from "./session-personas.js";
import { logInfo, logWarn } from "../utils/index.js";

/** Claude Code's names for the modes the user chooses from. */
export const CLAUDE_PERMISSION_MODES: Record<PermissionMode, string> = {
  ask: "default",
  auto: "auto",
  bypass: "bypassPermissions",
};

export interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

/** Runs a program with arguments, never through a shell. */
export type Runner = (file: string, args: readonly string[], env: NodeJS.ProcessEnv) => Promise<RunResult>;

const defaultRun: Runner = (file, args, env) =>
  new Promise((resolve) => {
    execFile(file, [...args], { env, timeout: 15_000, encoding: "utf8" }, (err, stdout, stderr) => {
      const code = err ? (typeof err.code === "number" ? err.code : 1) : 0;
      resolve({ code, stdout, stderr: stderr || (err && typeof err.code !== "number" ? err.message : "") });
    });
  });

function defaultIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

export interface LaunchProject {
  id: string;
  name: string;
  path: string;
}

export interface StartRequest {
  projectId: string;
  personaId: string | null;
  permissionMode: PermissionMode;
  /** Continue the persona's last conversation in this project, if it has one. */
  resume: boolean;
}

export type Problem =
  | "not_found"
  | "busy"
  | "claude_missing"
  | "tmux_missing"
  | "logged_out"
  | "remote_control_prompt"
  | "folder_trust"
  | "bypass_prompt"
  | "exited"
  | "no_report"
  | "not_started_here";

export type StartResult =
  | { ok: true; session: ClaudeSession; resumed: boolean }
  | { ok: false; status: 404 | 409 | 422 | 503; problem: Problem; message: string };

export type StopResult = { ok: true; session: ClaudeSession | undefined } | { ok: false; status: 404 | 409; problem: Problem; message: string };

export interface StartOptions {
  /** Whether sessions can be started now, and if not, why not. */
  claude: { ready: boolean; problem: string | null };
  personas: {
    id: string;
    name: string;
    description: string;
    /** The name it goes by in Adjutant; null until it was first used. */
    agentId: string | null;
    /** The open session that has it, if one does. */
    sessionId: string | null;
    /** Its newest conversation in each project it was started in. */
    lastConversations: { projectId: string; sessionId: string; at: string }[];
  }[];
}

export interface SessionLauncherDeps {
  store: SessionLaunchStore;
  personas: SessionPersonas;
  personaService: Pick<PersonaService, "getPersona" | "listPersonas" | "getCallsignOfPersona">;
  project: (projectId: string) => LaunchProject | undefined;
  /** Where the session's hooks and MCP connection reach this Adjutant. */
  adjutantUrl: string;
  /** Where the persona prompts for `--append-system-prompt-file` are written. */
  promptDir?: string | undefined;
  sessions?: (() => ClaudeSessionService | undefined) | undefined;
  env?: NodeJS.ProcessEnv | undefined;
  run?: Runner | undefined;
  /** The Claude Code process of a session, as its hooks reported it. */
  pidOf?: ((sessionId: string) => number | undefined) | undefined;
  isAlive?: ((pid: number) => boolean) | undefined;
  kill?: ((pid: number) => void) | undefined;
  /** How long a new session has to report before it counts as stuck. */
  startTimeoutMs?: number | undefined;
  pollMs?: number | undefined;
  now?: (() => number) | undefined;
}

export interface SessionLauncher {
  start(request: StartRequest): Promise<StartResult>;
  stop(sessionId: string): Promise<StopResult>;
  options(): Promise<StartOptions>;
  /** A launch's Claude Code reported a session (from the persona hook). */
  reported(launchId: string, sessionId: string): LaunchRecord | undefined;
  /** Whether Adjutant started a session, and in which mode. */
  describe(sessionId: string): { startedByAdjutant: boolean; permissionMode: PermissionMode | null };
}

/** The environment a session gets from Adjutant's (see sessionEnv). `STUB_` is for the stand-ins. */
const SESSION_ENV_KEYS = new Set(["HOME", "USER", "LOGNAME", "SHELL", "LANG", "TMPDIR", "CLAUDE_CONFIG_DIR"]);

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Plain words for the user, for each question Claude Code asks only once. */
function stuckMessage(problem: Problem, folder: string): string {
  const after = "Then start the session here again.";
  switch (problem) {
    case "remote_control_prompt":
      return `Claude Code asks once whether to turn on Remote Control. In a terminal on the Mac, run \`claude --remote-control\`, answer y and close it. ${after}`;
    case "folder_trust":
      return `Claude Code asks once whether you trust the folder ${folder}. In a terminal on the Mac, run \`cd ${folder} && claude\`, confirm that you trust it and close it. ${after}`;
    case "bypass_prompt":
      return `Claude Code asks once whether you accept bypass mode, in which it asks nothing before it acts. In a terminal on the Mac, run \`claude --permission-mode bypassPermissions\`, accept and close it. ${after}`;
    case "logged_out":
      return `Claude Code isn't logged in on this Mac. Run \`claude auth login\` once in a terminal there. ${after}`;
    case "exited":
      return `Claude Code ended right after it started. Run \`claude\` in a terminal in ${folder} to see why.`;
    default:
      return (
        "The session didn't report to Adjutant in time, so it was ended. Check that the Adjutant plugin is on " +
        `for this project (\`adjutant upgrade\` in ${folder}), or run \`claude\` in a terminal there to see what it asks.`
      );
  }
}

/** What a session that didn't report is stuck at, from the text in its window. */
export function diagnose(screen: string, exited: boolean): Problem {
  if (/Enable Remote Control\?/i.test(screen)) return "remote_control_prompt";
  if (/trust (this|the) (folder|files|directory|workspace)|Trust .+\?|Workspace not trusted|Do you trust/i.test(screen)) {
    return "folder_trust";
  }
  if (/Bypass Permissions mode/i.test(screen)) return "bypass_prompt";
  if (/not logged in|Select login method|claude auth login|Please run \/login|Invalid API key/i.test(screen)) return "logged_out";
  return exited ? "exited" : "no_report";
}

function tmuxName(agentId: string, launchId: string): string {
  return `adjutant-${agentId.replace(/[^A-Za-z0-9_-]/g, "-")}-${launchId.slice(0, 8)}`;
}

export function createSessionLauncher(deps: SessionLauncherDeps): SessionLauncher {
  const { store, personas, personaService } = deps;
  const env = deps.env ?? process.env;
  const run = deps.run ?? defaultRun;
  const sessions = deps.sessions ?? getClaudeSessionService;
  const isAlive = deps.isAlive ?? defaultIsAlive;
  const kill = deps.kill ?? ((pid: number) => process.kill(pid, "SIGTERM"));
  const now = deps.now ?? Date.now;
  const startTimeoutMs = deps.startTimeoutMs ?? 30_000;
  const pollMs = deps.pollMs ?? 250;
  const promptDir = deps.promptDir ?? join(homedir(), ".adjutant", "launches");
  const socket = env["ADJUTANT_TMUX_SOCKET"] || "adjutant";
  const home = env["HOME"] ?? homedir();

  /**
   * The folders to find programs in. launchd starts Adjutant with a short PATH, and Claude Code's
   * installer puts it in ~/.local/bin, so that and Homebrew's folders come after the PATH.
   */
  const searchPath = [
    ...(env["PATH"] ?? "").split(delimiter),
    join(home, ".local", "bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
    "/usr/bin",
    "/bin",
  ].filter((dir, i, all) => dir !== "" && all.indexOf(dir) === i);

  function find(program: string): string | undefined {
    for (const dir of searchPath) {
      const file = join(dir, program);
      try {
        accessSync(file, constants.X_OK);
        return file;
      } catch {
        // Not here.
      }
    }
    return undefined;
  }

  /**
   * What the sessions get of Adjutant's environment: what a shell would have, and no more. The
   * server's own keys (backend/.env) stay with it, and an API key would make Claude Code use it
   * instead of the user's account, with which Remote Control doesn't work.
   */
  const sessionEnv = (): NodeJS.ProcessEnv => ({
    ...Object.fromEntries(
      Object.entries(env).filter(([key]) => SESSION_ENV_KEYS.has(key) || key.startsWith("STUB_") || key.startsWith("LC_")),
    ),
    PATH: searchPath.join(delimiter),
  });

  const tmux = (tmuxPath: string, ...args: string[]): Promise<RunResult> =>
    run(tmuxPath, ["-L", socket, ...args], sessionEnv());

  function failure(status: 404 | 409 | 422 | 503, problem: Problem, message: string): StartResult {
    return { ok: false, status, problem, message };
  }

  /** Whether Claude Code is there and logged in. */
  async function checkClaude(): Promise<{ claude: string } | { status: 503; problem: Problem; message: string }> {
    const claude = find("claude");
    if (claude === undefined) {
      return { status: 503, problem: "claude_missing", message: "Claude Code isn't installed on this Mac, or Adjutant can't find it." };
    }
    const auth = await run(claude, ["auth", "status"], sessionEnv());
    try {
      const status = JSON.parse(auth.stdout) as { loggedIn?: unknown };
      if (status.loggedIn === false) {
        return { status: 503, problem: "logged_out", message: stuckMessage("logged_out", "") };
      }
    } catch {
      // An answer that isn't JSON says nothing either way. Starting will tell.
    }
    return { claude };
  }

  /** The session a launch reported, once it did. */
  function reportedSession(launch: LaunchRecord, expected: string): ClaudeSession | undefined {
    const service = sessions();
    const latest = store.latestSessionOf(launch.id);
    if (latest !== undefined) return service?.get(latest);
    // Without the persona hook, the session's own report says it. A resumed one was known before.
    const session = service?.get(expected);
    if (!session || session.status === "ended" || session.lastActivityAt < launch.startedAt) return undefined;
    store.linkSession(launch.id, session.id, new Date(now()).toISOString());
    return session;
  }

  /** Whether the session's window still runs a program. */
  async function isRunning(tmuxPath: string, name: string): Promise<boolean> {
    const panes = await tmux(tmuxPath, "list-panes", "-t", name, "-F", "#{pane_dead}");
    return panes.code === 0 && panes.stdout.trim() !== "" && !panes.stdout.includes("1");
  }

  function finish(launch: LaunchRecord, status: "failed" | "stopped", problem: string | null): void {
    store.saveLaunch({ ...launch, status, problem, endedAt: new Date(now()).toISOString() });
    rmSync(join(promptDir, `${launch.id}.md`), { force: true });
  }

  // A start that was under way when Adjutant stopped will never finish, and would keep its persona.
  for (const launch of store.listStarting()) finish(launch, "failed", "Adjutant restarted while the session started.");

  async function start(request: StartRequest): Promise<StartResult> {
    const project = deps.project(request.projectId);
    if (!project) return failure(404, "not_found", `There is no project ${request.projectId}.`);

    const persona = request.personaId !== null ? personaService.getPersona(request.personaId) : null;
    if (request.personaId !== null && !persona) return failure(404, "not_found", `There is no persona ${request.personaId}.`);
    if (persona) {
      const holder = personas.holderSession(persona);
      if (holder || store.isStarting(persona.id)) {
        const where = holder ? ` (${holder.title ?? holder.projectName ?? holder.cwd})` : "";
        return failure(409, "busy", `${persona.name} is in another session already${where}. Stop it, or take the persona from it, first.`);
      }
    }

    const tmuxPath = find("tmux");
    if (tmuxPath === undefined) {
      return failure(503, "tmux_missing", "Adjutant runs the sessions it starts in tmux, which isn't installed. Install it with `brew install tmux`.");
    }
    const checked = await checkClaude();
    if (!("claude" in checked)) return failure(checked.status, checked.problem, checked.message);

    const id = randomUUID();
    const agentId = persona ? personas.agentNameFor(persona) : makeUpName(project.name, id);
    const previous = persona && request.resume ? store.lastConversation(persona.id, project.id) : undefined;
    const sessionId = previous?.sessionId ?? randomUUID();
    const launch: LaunchRecord = {
      id,
      tmuxSession: tmuxName(agentId, id),
      agentId,
      projectId: project.id,
      personaId: persona?.id ?? null,
      permissionMode: request.permissionMode,
      resumedSession: previous?.sessionId ?? null,
      status: "starting",
      problem: null,
      startedAt: new Date(now()).toISOString(),
      endedAt: null,
    };

    const claudeArgs = [
      "--remote-control",
      agentId,
      "--name",
      agentId,
      "--permission-mode",
      CLAUDE_PERMISSION_MODES[request.permissionMode],
    ];
    if (persona) {
      mkdirSync(promptDir, { recursive: true, mode: 0o700 });
      const file = join(promptDir, `${id}.md`);
      writeFileSync(file, personas.identity(persona), { mode: 0o600 });
      claudeArgs.push("--append-system-prompt-file", file);
      // The persona moves to this session: a conversation that had it before doesn't take it back.
      store.removeHolderOfPersona(persona.id);
    }
    claudeArgs.push(...(previous ? ["--resume", previous.sessionId] : ["--session-id", sessionId]));

    store.saveLaunch(launch);
    const created = await tmux(
      tmuxPath,
      "new-session",
      "-d",
      "-s",
      launch.tmuxSession,
      "-c",
      project.path,
      "-x",
      "200",
      "-y",
      "50",
      "-e",
      `ADJUTANT_AGENT_ID=${agentId}`,
      "-e",
      `ADJUTANT_LAUNCH_ID=${id}`,
      "-e",
      `ADJUTANT_URL=${deps.adjutantUrl}`,
      "-e",
      `PATH=${searchPath.join(delimiter)}`,
      "--",
      checked.claude,
      ...claudeArgs,
    );
    if (created.code !== 0) {
      const message = `tmux couldn't start the session: ${created.stderr.trim() || `exit code ${created.code}`}`;
      finish(launch, "failed", message);
      return failure(503, "exited", message);
    }
    // Keep the window when Claude Code exits while starting, to read why.
    await tmux(tmuxPath, "set-option", "-t", launch.tmuxSession, "remain-on-exit", "on");
    logInfo("started a Claude session", { launch: id, agentId, project: project.id, mode: request.permissionMode });

    const deadline = now() + startTimeoutMs;
    let exited = false;
    for (;;) {
      const session = reportedSession(launch, sessionId);
      if (session) {
        store.saveLaunch({ ...launch, status: "running" });
        await tmux(tmuxPath, "set-option", "-t", launch.tmuxSession, "remain-on-exit", "off");
        return { ok: true, session: sessions()?.get(session.id) ?? session, resumed: previous !== undefined };
      }
      if (!(await isRunning(tmuxPath, launch.tmuxSession))) {
        exited = true;
        break;
      }
      if (now() >= deadline) break;
      await sleep(pollMs);
    }

    // Stuck or gone: read the window, only to tell the user why.
    const screen = await tmux(tmuxPath, "capture-pane", "-p", "-J", "-t", launch.tmuxSession, "-S", "-200");
    const problem = diagnose(screen.stdout, exited);
    await tmux(tmuxPath, "kill-session", "-t", launch.tmuxSession);
    const message = stuckMessage(problem, project.path);
    logWarn("a Claude session Adjutant started didn't report", { launch: id, problem });
    finish(launch, "failed", message);
    return failure(422, problem, message);
  }

  async function stop(sessionId: string): Promise<StopResult> {
    const service = sessions();
    const session = service?.get(sessionId);
    const launch = store.launchOfSession(sessionId);
    if (!session) return { ok: false, status: 404, problem: "not_found", message: `There is no session ${sessionId}.` };
    if (!launch) {
      return {
        ok: false,
        status: 409,
        problem: "not_started_here",
        message: "Adjutant only stops sessions it started. End this one where it runs.",
      };
    }

    const tmuxPath = find("tmux");
    if (tmuxPath !== undefined) await tmux(tmuxPath, "kill-session", "-t", launch.tmuxSession);

    // Closing the window hangs up on Claude Code. Make sure it is gone.
    const pid = deps.pidOf?.(sessionId);
    if (pid !== undefined) {
      const deadline = now() + 3000;
      while (isAlive(pid) && now() < deadline) await sleep(100);
      if (isAlive(pid)) {
        try {
          kill(pid);
        } catch {
          // Gone just now.
        }
      }
    }
    if (service?.get(sessionId)?.status !== "ended") {
      service?.handleHook({ session_id: sessionId, hook_event_name: "SessionEnd" }, {});
    }
    finish(launch, "stopped", null);
    logInfo("stopped a Claude session", { launch: launch.id, session: sessionId });
    return { ok: true, session: service?.get(sessionId) };
  }

  async function options(): Promise<StartOptions> {
    const checked = await checkClaude();
    const service = sessions();
    return {
      claude: "claude" in checked ? { ready: true, problem: null } : { ready: false, problem: checked.message },
      personas: personaService.listPersonas(true).map((persona) => {
        const agentId = personaService.getCallsignOfPersona(persona.id);
        const holder = agentId !== null ? service?.openSessionsFor(agentId)[0] : undefined;
        return {
          id: persona.id,
          name: persona.name,
          description: persona.description,
          agentId,
          sessionId: holder?.id ?? null,
          lastConversations: store.conversationsOf(persona.id),
        };
      }),
    };
  }

  return {
    start,
    stop,
    options,
    reported: (launchId, sessionId) => {
      const launch = store.getLaunch(launchId);
      if (launch) store.linkSession(launchId, sessionId, new Date(now()).toISOString());
      return launch;
    },
    describe: (sessionId) => {
      const launch = store.launchOfSession(sessionId);
      return { startedByAdjutant: launch !== undefined, permissionMode: launch?.permissionMode ?? null };
    },
  };
}
