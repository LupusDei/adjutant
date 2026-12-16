/**
 * Runs `npm run sandbox` for real: both servers, the sample data and the pretend agents. It is
 * the one test that starts all of Adjutant the way a person does.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

const SCRIPT = resolve(dirname(fileURLToPath(import.meta.url)), "../../../scripts/sandbox.mjs");
const START_TIMEOUT_MS = 120_000;

let folder: string;
let web: number;
let sandbox: ChildProcess;
let output = "";

function isTaken(port: number): Promise<boolean> {
  return new Promise((done) => {
    const socket = connect({ port, host: "127.0.0.1" });
    socket.once("connect", () => { socket.destroy(); done(true); });
    socket.once("error", () => { done(false); });
  });
}

/** A port that is free together with the one after it, which the API uses. */
async function freePorts(): Promise<number> {
  for (;;) {
    const port = 20_000 + Math.floor(Math.random() * 20_000);
    if (!(await isTaken(port)) && !(await isTaken(port + 1))) return port;
  }
}

/** What the web app gets when it asks the API. */
async function api<T>(path: string): Promise<T> {
  const response = await fetch(`http://127.0.0.1:${web}/api${path}`);
  return ((await response.json()) as { data: T }).data;
}

beforeAll(async () => {
  folder = mkdtempSync(join(tmpdir(), "adjutant-sandbox-"));
  web = await freePorts();
  sandbox = spawn(process.execPath, [SCRIPT, folder], { env: { ...process.env, PORT: String(web) } });
  await new Promise<void>((ready, fail) => {
    const read = (chunk: Buffer): void => {
      output += chunk.toString();
      if (output.includes("The sandbox is ready")) ready();
    };
    sandbox.stdout?.on("data", read);
    sandbox.stderr?.on("data", read);
    sandbox.once("exit", (code) => { fail(new Error(`The sandbox stopped with code ${code}:\n${output}`)); });
  });
}, START_TIMEOUT_MS);

afterAll(() => {
  sandbox.kill();
  rmSync(folder, { recursive: true, force: true });
});

describe("the sandbox", () => {
  it("should serve the web app", async () => {
    const page = await fetch(`http://127.0.0.1:${web}/`);

    expect(page.status).toBe(200);
    expect(await page.text()).toContain('<div id="root">');
  });

  it("should have something to look at in every part of the app", async () => {
    const { tasks } = await api<{ tasks: { status: string; parentId: string | null }[] }>("/tasks?status=all");
    const { questions } = await api<{ questions: unknown[] }>("/questions");

    expect(new Set(tasks.map((task) => task.status))).toEqual(new Set(["todo", "in_progress", "done"]));
    expect(tasks.some((task) => task.parentId)).toBe(true);
    expect(questions).toHaveLength(1);
    expect(await api<unknown[]>("/proposals")).toHaveLength(1);
    expect(await api<unknown[]>("/artifacts")).toHaveLength(1);
    expect((await api<{ items: unknown[] }>("/messages")).items.length).toBeGreaterThan(1);
  });

  it("should have agents at work", async () => {
    const agents = await api<{ name: string; status: string }[]>("/agents");

    expect(agents.map(({ name, status }) => ({ name, status }))).toEqual(
      expect.arrayContaining([
        { name: "raynor", status: "working" },
        { name: "nova", status: "blocked" },
      ]),
    );
  });

  it("should keep its data apart from that of the real Adjutant", () => {
    expect(existsSync(join(folder, "home", ".adjutant", "adjutant.db"))).toBe(true);
    expect(existsSync(join(process.env["HOME"] ?? "", ".adjutant"))).toBe(false);
  });

  it("should not try to start agents of its own", () => {
    expect(output).not.toContain("does nothing in the sandbox");
  });

  it("should refuse to start on ports that are in use", async () => {
    const second = spawn(process.execPath, [SCRIPT, folder], { env: { ...process.env, PORT: String(web) } });
    let message = "";
    second.stderr.on("data", (chunk: Buffer) => { message += chunk.toString(); });
    const code = await new Promise((done) => second.once("exit", done));

    expect(code).toBe(1);
    expect(message).toContain(`Port ${web} is in use`);
  });

  it("should stop both servers when it is stopped", async () => {
    const stopped = new Promise((done) => sandbox.once("exit", done));
    sandbox.kill("SIGTERM");
    await stopped;

    expect(await isTaken(web)).toBe(false);
    expect(await isTaken(web + 1)).toBe(false);
  });
});
