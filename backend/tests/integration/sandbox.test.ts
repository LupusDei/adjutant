/**
 * Runs `npm run sandbox` for real: both servers, the sample data and the pretend agents. It is
 * the one test that starts all of Adjutant the way a person does.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { request } from "node:http";
import { connect } from "node:net";
import { networkInterfaces, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { WebSocket } from "ws";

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

/** A port that is free together with the next three, for the API, published pages and the gate. */
async function freePorts(): Promise<number> {
  for (;;) {
    const port = 20_000 + Math.floor(Math.random() * 20_000);
    const taken = await Promise.all([port, port + 1, port + 2, port + 3].map(isTaken));
    if (!taken.includes(true)) return port;
  }
}

/** What the web app gets when it asks the API. */
async function api<T>(path: string): Promise<T> {
  const response = await fetch(`http://127.0.0.1:${web}/api${path}`);
  return ((await response.json()) as { data: T }).data;
}

/** Sends something, as a browser does for the website `origin` when that is at the address `host`. */
function post(port: number, { host = `localhost:${port}`, origin = `http://${host}` }): Promise<number | undefined> {
  return new Promise((done, fail) => {
    const headers = { host, origin, "content-type": "application/json" };
    const req = request({ host: "127.0.0.1", port, path: "/api/tasks", method: "POST", headers }, (res) => {
      res.resume();
      done(res.statusCode);
    });
    req.once("error", fail);
    req.end("{}");
  });
}

function canOpenSocket(port: number, origin: string): Promise<boolean> {
  return new Promise((done) => {
    const socket = new WebSocket(`ws://localhost:${port}/ws/chat`, { origin });
    socket.once("open", () => { socket.close(); done(true); });
    socket.once("error", () => { done(false); });
  });
}

/** Asks over the network, with a sender's address that isn't the one it asks, as from another computer. */
function answersOthers(port: number, address: string): Promise<boolean> {
  return new Promise((done) => {
    const socket = connect({ port, host: address, localAddress: "127.0.0.1" }, () => {
      socket.write("GET / HTTP/1.1\r\nHost: localhost\r\n\r\n");
    });
    socket.once("data", () => { socket.destroy(); done(true); });
    socket.once("error", () => { done(false); });
    socket.once("close", () => { done(false); });
  });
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

  it("should answer its own web app, and no other website", async () => {
    for (const port of [web, web + 1]) {
      // The task has no title. Only somebody who may talk to the API gets to hear that.
      expect(await post(port, {})).toBe(400);
      expect(await post(port, { origin: "https://example.org" })).toBe(403);
      // A website can also have its own name lead to this computer.
      expect(await post(port, { host: `example.org:${port}` })).toBe(403);

      expect(await canOpenSocket(port, `http://localhost:${port}`)).toBe(true);
      expect(await canOpenSocket(port, "https://example.org")).toBe(false);
    }
  });

  it("should answer no other computer", async () => {
    const addresses = Object.values(networkInterfaces()).flat();
    const address = addresses.find((each) => each?.family === "IPv4" && !each.internal)?.address;
    if (!address) return; // Not connected to anything

    for (const port of [web, web + 1, web + 2, web + 3]) expect(await answersOthers(port, address)).toBe(false);
  });

  it("should have a gate for other devices, which lets nobody through without a key", async () => {
    const gate = `http://127.0.0.1:${web + 3}`;
    const asTailscale = { "X-Forwarded-For": "100.101.102.103" };

    expect((await fetch(`${gate}/api/tasks`, { headers: asTailscale })).status).toBe(401);

    // Keys are made on this computer, without a key.
    const made = await fetch(`http://127.0.0.1:${web}/api/keys`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: `http://127.0.0.1:${web}` },
      body: JSON.stringify({ label: "phone" }),
    });
    const { key } = ((await made.json()) as { data: { key: string } }).data;
    const withKey = { ...asTailscale, Authorization: `Bearer ${key}` };

    expect(made.status).toBe(201);
    expect((await fetch(`${gate}/api/tasks?status=all`, { headers: withKey })).status).toBe(200);
    expect(await (await fetch(`${gate}/`, { headers: withKey })).text()).toContain('<div id="root">');
    // Without the gate, the web app here still needs no key.
    expect((await fetch(`http://127.0.0.1:${web}/api/tasks`)).status).toBe(200);
  });

  it("should have published pages on a port of their own, with nothing else", async () => {
    const at = (path: string) => fetch(`http://127.0.0.1:${web + 2}${path}`);

    expect(await (await at("/health")).json()).toEqual({ status: "ok", serves: "published pages" });
    expect((await at("/api/tasks")).status).toBe(404);
  });

  it("should refuse to start on ports that are in use", async () => {
    const second = spawn(process.execPath, [SCRIPT, folder], { env: { ...process.env, PORT: String(web) } });
    let message = "";
    second.stderr.on("data", (chunk: Buffer) => { message += chunk.toString(); });
    const code = await new Promise((done) => second.once("exit", done));

    expect(code).toBe(1);
    expect(message).toContain(`Port ${web} is in use`);
  });

  it("should stop all servers when it is stopped", async () => {
    const stopped = new Promise((done) => sandbox.once("exit", done));
    sandbox.kill("SIGTERM");
    await stopped;

    for (const port of [web, web + 1, web + 2, web + 3]) expect(await isTaken(port)).toBe(false);
  });
});
