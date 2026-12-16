#!/usr/bin/env node
/**
 * Starts a second Adjutant to try changes on, next to the one that is running:
 *
 *   npm run sandbox              web app on port 4310; the next three are for the API, published pages
 *                                and the gate, through which your other devices come in with a key
 *   PORT=4320 npm run sandbox    the same somewhere else, for a second checkout
 *
 * It comes with a sample project and two pretend agents, and can't reach the real Adjutant:
 * its database, keys and uploads are in .sandbox/ (delete the folder to start over), it gets
 * neither your environment nor backend/.env, and the programs that would act outside of that
 * folder are replaced by ones that do nothing. Sessions started from its Sessions view run stand-ins
 * for `claude` and `tmux` (backend/tests/fixtures/stub-bin), which report like a real session does
 * but do no work, so nothing there reaches Claude.
 *
 * The API restarts by itself when its code changes, and the web app reloads.
 */

import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { connect } from "node:net";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FOLDER = resolve(process.argv[2] ?? join(REPO, ".sandbox"));
const PROJECT = join(FOLDER, "corner-shop");
const WEB_PORT = Number(process.env.PORT ?? 4310);
const API_PORT = WEB_PORT + 1;
const GATE_PORT = API_PORT + 2;
const API = `http://127.0.0.1:${API_PORT}`;
const WEB = `http://localhost:${WEB_PORT}`;
const GATE = `http://localhost:${GATE_PORT}`;
const STAND_INS = join(REPO, "backend", "tests", "fixtures", "stub-bin");

const require = createRequire(join(REPO, "backend", "package.json"));
const { Client } = require("@modelcontextprotocol/sdk/client/index.js");
const { StreamableHTTPClientTransport } = require("@modelcontextprotocol/sdk/client/streamableHttp.js");

const ENVIRONMENT = {
  HOME: join(FOLDER, "home"),
  PATH: [join(FOLDER, "bin"), STAND_INS, dirname(process.execPath), "/usr/bin", "/bin"].join(":"),
  USER: "sandbox",
  LANG: "en_US.UTF-8",
  // Keeps the API from reading backend/.env, where the real keys are.
  DOTENV_CONFIG_PATH: "/dev/null",
  ADJUTANT_PROJECT_ROOT: PROJECT,
  PORT: String(API_PORT),
  VITE_PORT: String(WEB_PORT),
  VITE_API_PORT: String(API_PORT),
  AUDIO_CACHE_DIR: join(FOLDER, "audio"),
  // Where the stand-in for tmux keeps the sessions it runs, and the name of Adjutant's tmux server.
  STUB_TMUX_DIR: join(FOLDER, "tmux"),
  ADJUTANT_TMUX_SOCKET: "sandbox",
  ...(process.env.TMPDIR && { TMPDIR: process.env.TMPDIR }),
};

// ============================================================================
// The folder
// ============================================================================

function prepareFolder() {
  mkdirSync(ENVIRONMENT.HOME, { recursive: true });
  mkdirSync(join(FOLDER, "bin"), { recursive: true });
  for (const program of ["ngrok", "pkill"]) {
    const standIn = `#!/bin/sh\necho "${program} does nothing in the sandbox" >&2\nexit 1\n`;
    writeFileSync(join(FOLDER, "bin", program), standIn, { mode: 0o755 });
  }

  if (existsSync(PROJECT)) return;
  mkdirSync(PROJECT);
  writeFileSync(join(PROJECT, "README.md"), "# Corner shop\n\nThe sample project of the Adjutant sandbox.\n");
  const git = (...args) => execFileSync("git", args, { cwd: PROJECT, env: ENVIRONMENT, stdio: "ignore" });
  git("init", "--initial-branch=main");
  git("add", ".");
  git("-c", "user.name=Sandbox", "-c", "user.email=sandbox@localhost", "commit", "-m", "Open the shop");
}

// ============================================================================
// The servers
// ============================================================================

function answers(host, port) {
  return new Promise((done) => {
    const socket = connect({ host, port });
    socket.once("connect", () => {
      socket.destroy();
      done(true);
    });
    socket.once("error", () => done(false));
  });
}

async function requireFreePorts() {
  for (const port of [WEB_PORT, API_PORT, API_PORT + 1, GATE_PORT]) {
    if ((await answers("127.0.0.1", port)) || (await answers("::1", port))) {
      console.error(`Port ${port} is in use. Choose another one: PORT=${WEB_PORT + 10} npm run sandbox`);
      process.exit(1);
    }
  }
}

const running = new Set();

/** Stops both servers, since neither is any use without the other, and ends once they are gone. */
function stop(code) {
  process.exitCode ??= code;
  if (running.size === 0) process.exit();
  for (const server of running) server.kill();
}

/** Process ids of the servers, which stand in for Claude Code processes below. */
const pids = [];

function start(folder, command) {
  const server = spawn(process.execPath, command, {
    cwd: join(REPO, folder),
    env: ENVIRONMENT,
    stdio: ["ignore", "inherit", "inherit"],
  });
  running.add(server);
  pids.push(server.pid);
  server.once("exit", (code) => {
    running.delete(server);
    stop(code ?? 0);
  });
}

async function untilReady(url) {
  for (;;) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {
      // Not listening yet.
    }
    await new Promise((done) => setTimeout(done, 250));
  }
}

// ============================================================================
// The sample data
// ============================================================================

/** Connects the way Claude Code does with the `.mcp.json` that `adjutant init` writes. */
async function connectAgent(name) {
  const client = new Client({ name: "sandbox", version: "1.0.0" });
  const headers = { "X-Agent-Id": name, "X-Project-Root": PROJECT };
  await client.connect(new StreamableHTTPClientTransport(new URL(`${API}/mcp`), { requestInit: { headers } }));
  return {
    client,
    async use(tool, args) {
      const answer = JSON.parse((await client.callTool({ name: tool, arguments: args })).content[0].text);
      if (answer.error) throw new Error(`${tool}: ${answer.error}`);
      return answer;
    },
  };
}

/**
 * Reports a Claude Code session the way the plugin's hooks do. Adjutant ends a session whose
 * process is gone, so each pretend session borrows a process of the sandbox that keeps running.
 */
async function reportSession(agent, pid, hooks) {
  for (const [hook_event_name, more] of hooks) {
    const query = new URLSearchParams({ pid: String(pid), agent });
    await fetch(`${API}/hooks/claude?${query}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ session_id: `sandbox-${agent}`, hook_event_name, cwd: PROJECT, ...more }),
    });
  }
}

/** As the browser does it: through the web app, and saying which page it comes from. */
async function writeAsUser(to, body) {
  const response = await fetch(`${WEB}/api/messages`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: WEB },
    body: JSON.stringify({ to, body }),
  });
  if (!response.ok) throw new Error(`Writing to ${to}: ${await response.text()}`);
}

/** Raynor and Uncle Bob as they are in a real Adjutant: one made himself, the user made the other. */
async function addPersonas(raynor) {
  await raynor.use("create_persona", {
    callsign: "raynor",
    name: "Raynor",
    description: "Marshal turned rebel leader. Ships working software by refusing to let the team down.",
    traits: {
      architecture_focus: 7, product_design: 8, uiux_focus: 2, qa_scalability: 5, qa_correctness: 13, testing_unit: 10,
      testing_acceptance: 12, modular_architecture: 7, business_objectives: 10, technical_depth: 10, code_review: 13,
      documentation: 3,
    },
  });
  const response = await fetch(`${WEB}/api/personas`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: WEB },
    body: JSON.stringify({
      name: "Uncle Bob",
      description: "A deep architect with a passion for clean well tested software",
      traits: {
        architecture_focus: 17, product_design: 0, uiux_focus: 0, qa_scalability: 3, qa_correctness: 2, testing_unit: 9,
        testing_acceptance: 15, modular_architecture: 15, business_objectives: 5, technical_depth: 16, code_review: 16,
        documentation: 2,
      },
    }),
  });
  if (!response.ok) throw new Error(`Adding a persona: ${await response.text()}`);
}

async function addSampleData(raynor, nova) {
  await addPersonas(raynor);
  const addTask = async (title, more = {}) => (await raynor.use("create_task", { title, ...more })).id;

  const payments = await addTask("Take card payments", {
    description: "At the till and on the website, with the same provider.",
    priority: "high",
    assignee: "raynor",
  });
  const terminal = await addTask("Connect the card terminal", { parentId: payments, assignee: "raynor" });
  const receipt = await addTask("Print the receipt", { parentId: payments, assignee: "raynor" });
  await addTask("Refund a payment", { parentId: payments });
  const milk = await addTask("Correct the price of the oat milk", { priority: "high", assignee: "nova" });
  await addTask("Show what is running low");
  await addTask("Sort the shelves by what sells best", { priority: "low" });
  const hours = await addTask("Put the opening hours on the start page", { assignee: "nova" });

  await raynor.use("complete_task", { id: terminal });
  await raynor.use("update_task", { id: receipt, status: "in_progress" });
  await nova.use("complete_task", { id: hours });
  await nova.use("update_task", { id: milk, status: "in_progress" });

  await writeAsUser("raynor", "How far are the card payments?");
  await raynor.use("send_message", {
    to: "user",
    body: "The terminal is connected and takes a test payment. **The receipt** is next, then refunds.",
  });
  await nova.use("file_question", {
    body: "What should the oat milk cost?",
    context: "The label on the shelf says 2.49, the supplier's new list says 2.79. I would go with the list.",
    category: "decision",
    urgency: "high",
    suggestedOptions: ["2.49", "2.79"],
    taskId: milk,
  });
  await raynor.use("create_proposal", {
    title: "Let customers order ahead",
    description:
      "## Why\n\nBetween 12 and 1 the queue reaches the door, and people leave.\n\n" +
      "## How\n\nA page with today's sandwiches, a time to pick them up, and payment at the till.",
    type: "product",
  });
  await raynor.use("create_artifact", {
    title: "Customers by hour",
    description: "One week in the shop",
    html:
      "<h1>Customers by hour</h1><p>Noon is the only time we need a second person at the till.</p>" +
      '<svg viewBox="0 0 320 120" role="img" aria-label="Customers by hour">' +
      [18, 34, 52, 110, 61, 30, 44, 26]
        .map((count, i) => `<rect x="${i * 40 + 4}" y="${120 - count}" width="32" height="${count}" fill="#2a9d8f"/>`)
        .join("") +
      "</svg>",
  });
}

// ============================================================================

process.on("SIGINT", () => stop(0));
process.on("SIGTERM", () => stop(0));
// In case this script fails. Otherwise the servers would go on without it.
process.on("exit", () => running.forEach((server) => server.kill()));

await requireFreePorts();
prepareFolder();
start("backend", ["node_modules/tsx/dist/cli.mjs", "watch", "--clear-screen=false", "src/index.ts"]);
start("frontend", ["node_modules/vite/bin/vite.js", "--clearScreen", "false"]);
await untilReady(`${API}/health`);
await untilReady(WEB);

await reportSession("raynor", process.pid, [
  ["SessionStart", { source: "startup" }],
  ["UserPromptSubmit", { prompt: "Print the receipt after a card payment" }],
]);
await reportSession("nova", pids[1], [
  ["SessionStart", { source: "startup" }],
  ["UserPromptSubmit", { prompt: "Correct the price of the oat milk" }],
  ["Notification", { notification_type: "permission_prompt", message: "Claude needs your permission to use Bash" }],
]);

const raynor = await connectAgent("raynor");
const nova = await connectAgent("nova");
if ((await raynor.use("list_tasks", { status: "all" })).tasks.length === 0) await addSampleData(raynor, nova);
await raynor.use("set_status", { status: "working", task: "Print the receipt" });
await nova.use("set_status", { status: "blocked", task: "Waiting for the price of the oat milk" });

// The API restarts when its code changes. A request is what brings an agent back after that.
setInterval(() => {
  for (const { client } of [raynor, nova]) client.ping().catch(() => {});
}, 5_000);

// The iOS app takes "localhost" for "no server chosen yet", and 0.0.0.0 leads to the same place.
console.log(`
The sandbox is ready: ${WEB}
As your other devices see it, through the gate: ${GATE}
  It wants an access key. Make one here in Settings, under Access Keys.
iOS app in the simulator: xcrun simctl launch --terminate-running-process booted com.jmm.adjutant -apiBaseURL http://0.0.0.0:${WEB_PORT}/api
  Through the gate: -apiBaseURL http://0.0.0.0:${GATE_PORT}/api, and the key in the app's settings.
`);
