/**
 * The gate, between Tailscale and the web app: real servers on real ports, and a real WebSocket.
 * In front of it, the requests as the phone and the browser send them. Behind it, a stand-in for
 * the web app that says what reached it.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, request as httpRequest, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { WebSocket, WebSocketServer } from "ws";

import { createAccessGate } from "../../src/services/access-gate.js";
import { generateApiKey } from "../../src/services/api-key-service.js";
import { logWarn } from "../../src/utils/index.js";

vi.mock("../../src/utils/index.js", async (original) => ({
  ...(await original<typeof import("../../src/utils/index.js")>()),
  logWarn: vi.fn(),
  logInfo: vi.fn(),
}));

/** What the web app behind the gate got. */
const reached: { url: string; headers: IncomingHttpHeaders }[] = [];
let webApp: Server;
let gate: Server;
let folder: string;

/** Tailscale passes every request on from this computer, and says for whom in X-Forwarded-For. */
const PHONE = { "X-Forwarded-For": "100.101.102.103" };

beforeAll(async () => {
  webApp = createServer((req, res) => {
    reached.push({ url: req.url ?? "", headers: req.headers });
    res.writeHead(200, { "Content-Type": "application/json", "Set-Cookie": "theme=pipboy" });
    res.end(JSON.stringify({ app: "adjutant" }));
  });
  const sockets = new WebSocketServer({ server: webApp });
  sockets.on("connection", (socket, req) => {
    reached.push({ url: req.url ?? "", headers: req.headers });
    socket.on("message", (text) => { socket.send(`echo ${text.toString()}`); });
  });
  await new Promise<void>((ready) => webApp.listen(0, "127.0.0.1", ready));

  gate = createAccessGate({ webPort: (webApp.address() as AddressInfo).port, tries: 3, lockout: 60_000 });
  await new Promise<void>((ready) => gate.listen(0, "127.0.0.1", ready));
});

afterAll(async () => {
  await new Promise((done) => gate.close(done));
  await new Promise((done) => webApp.close(done));
});

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "adjutant-gate-"));
  process.env["API_KEYS_PATH"] = join(folder, "api-keys.json");
  reached.length = 0;
});

afterEach(() => {
  delete process.env["API_KEYS_PATH"];
  rmSync(folder, { recursive: true, force: true });
  vi.clearAllMocks();
});

interface Answer {
  status: number;
  headers: IncomingHttpHeaders;
  body: string;
}

let nextClient = 1;
/** Every test comes from a phone of its own, so that one's wrong guesses don't count for another. */
function aPhone(): Record<string, string> {
  return { "X-Forwarded-For": `100.64.0.${nextClient++}` };
}

function ask(path: string, headers: Record<string, string> = PHONE, method = "GET", body?: string): Promise<Answer> {
  return new Promise((done, fail) => {
    const { port } = gate.address() as AddressInfo;
    const req = httpRequest({ host: "127.0.0.1", port, path, method, headers }, (res) => {
      let text = "";
      res.on("data", (chunk: Buffer) => { text += chunk.toString(); });
      res.on("end", () => { done({ status: res.statusCode ?? 0, headers: res.headers, body: text }); });
    });
    req.on("error", fail);
    req.end(body);
  });
}

function enter(key: string, headers: Record<string, string>, next = "/tasks"): Promise<Answer> {
  const form = new URLSearchParams({ key, next }).toString();
  return ask("/_gate/key", { ...headers, "Content-Type": "application/x-www-form-urlencoded" }, "POST", form);
}

/** Opens a WebSocket through the gate. It resolves with what the first message got back, or the refusal. */
function openSocket(headers: Record<string, string>): Promise<{ status: number } | { echo: string }> {
  return new Promise((done) => {
    const { port } = gate.address() as AddressInfo;
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws/chat`, { headers });
    socket.on("unexpected-response", (_req, res) => {
      done({ status: res.statusCode ?? 0 });
      socket.terminate();
    });
    socket.on("open", () => { socket.send("hello"); });
    socket.on("message", (text: Buffer) => {
      done({ echo: text.toString() });
      socket.close();
    });
    socket.on("error", () => {});
  });
}

describe("the gate", () => {
  it("should let nobody in while there is no key at all", async () => {
    const asked = await ask("/", { ...aPhone(), Authorization: "Bearer adj_anything" });
    const socket = await openSocket({ ...aPhone(), Authorization: "Bearer adj_anything" });

    expect(asked.status).toBe(401);
    expect(socket).toEqual({ status: 401 });
    expect(reached).toEqual([]);
  });

  it("should answer a request without a key with the page that asks for one, and nothing else", async () => {
    generateApiKey("phone");

    const answer = await ask("/api/tasks?status=open", aPhone());

    expect(answer.status).toBe(401);
    expect(answer.headers["content-type"]).toContain("text/html");
    expect(answer.headers["www-authenticate"]).toBe('Bearer realm="Adjutant"');
    expect(answer.headers["cache-control"]).toBe("no-store");
    expect(answer.body).toContain('<form method="post" action="/_gate/key">');
    expect(answer.body).toContain('value="/api/tasks?status=open"');
    expect(answer.body).toContain("adjutant keys create");
    expect(reached).toEqual([]);
  });

  it("should look the same whether or not there are keys, so it gives nothing away", async () => {
    const before = await ask("/", aPhone());
    generateApiKey("phone");
    const after = await ask("/", aPhone());

    expect(before.status).toBe(after.status);
    expect(before.body).toBe(after.body);
  });

  it("should refuse a wrong key", async () => {
    generateApiKey("phone");

    const answer = await ask("/api/tasks", { ...aPhone(), Authorization: "Bearer adj_wrong" });

    expect(answer.status).toBe(401);
    expect(reached).toEqual([]);
  });

  it("should pass a request with a valid key on to the web app, and say for whom", async () => {
    const key = generateApiKey("phone");

    const answer = await ask("/api/tasks", {
      ...PHONE,
      Authorization: `Bearer ${key}`,
      Host: "my-mac.tail1234.ts.net:8443",
    });

    expect(answer.status).toBe(200);
    expect(JSON.parse(answer.body)).toEqual({ app: "adjutant" });
    expect(answer.headers["set-cookie"]).toEqual(["theme=pipboy"]);
    expect(reached).toHaveLength(1);
    expect(reached[0]!.url).toBe("/api/tasks");
    // The backend checks the key once more, and the address the user opened tells it whose page asks.
    expect(reached[0]!.headers.authorization).toBe(`Bearer ${key}`);
    expect(reached[0]!.headers.host).toBe("my-mac.tail1234.ts.net:8443");
    expect(reached[0]!.headers["x-forwarded-for"]).toBe("100.101.102.103, 127.0.0.1");
  });

  it("should say for whom it passes a request on, also when nobody said so before", async () => {
    const key = generateApiKey("phone");

    await ask("/", { Authorization: `Bearer ${key}` });

    // Then the backend still knows that the request did not start on this computer.
    expect(reached[0]!.headers["x-forwarded-for"]).toBe("127.0.0.1");
  });

  it("should let a browser enter the key once, and then keep it in a cookie", async () => {
    const key = generateApiKey("phone");
    const browser = aPhone();

    const entered = await enter(key, browser);
    const cookie = entered.headers["set-cookie"]?.[0] ?? "";
    const page = await ask("/tasks", { ...browser, Cookie: cookie.split(";")[0]! });

    expect(entered.status).toBe(303);
    expect(entered.headers.location).toBe("/tasks");
    expect(cookie).toBe(`adjutant_key=${key}; Path=/; Max-Age=31536000; HttpOnly; Secure; SameSite=Strict`);
    expect(page.status).toBe(200);
    expect(reached.map(({ url }) => url)).toEqual(["/tasks"]);
  });

  it("should open the WebSocket of a browser that has the cookie", async () => {
    const key = generateApiKey("phone");

    expect(await openSocket({ ...aPhone(), Cookie: `adjutant_key=${key}` })).toEqual({ echo: "echo hello" });
  });

  it("should open the WebSocket of the phone, which sends the key in the header", async () => {
    const key = generateApiKey("phone");

    const socket = await openSocket({ ...PHONE, Authorization: `Bearer ${key}` });

    expect(socket).toEqual({ echo: "echo hello" });
    expect(reached[0]!.headers["x-forwarded-for"]).toBe("100.101.102.103, 127.0.0.1");
  });

  it("should refuse a WebSocket without a key, or with a wrong one", async () => {
    generateApiKey("phone");

    expect(await openSocket(aPhone())).toEqual({ status: 401 });
    expect(await openSocket({ ...aPhone(), Authorization: "Bearer adj_wrong" })).toEqual({ status: 401 });
    expect(reached).toEqual([]);
  });

  it("should say that an entered key is wrong, and set no cookie", async () => {
    generateApiKey("phone");

    const answer = await enter("adj_wrong", aPhone());

    expect(answer.status).toBe(401);
    expect(answer.headers["set-cookie"]).toBeUndefined();
    expect(answer.body).toContain("That key is not right.");
  });

  it("should forget a cookie whose key was revoked, so that a new key can be entered", async () => {
    generateApiKey("phone");

    const answer = await ask("/", { ...aPhone(), Cookie: "adjutant_key=adj_revoked" });

    expect(answer.status).toBe(401);
    expect(answer.headers["set-cookie"]?.[0]).toContain("adjutant_key=; Path=/; Max-Age=0");
  });

  it("should only send a browser back to a page of its own after the key", async () => {
    const key = generateApiKey("phone");

    for (const next of ["//example.org/", "https://example.org/", "/\\example.org", "tasks"]) {
      expect((await enter(key, aPhone(), next)).headers.location, next).toBe("/");
    }
  });

  it("should stop checking keys for a while after too many wrong ones", async () => {
    const key = generateApiKey("phone");
    const guesser = aPhone();

    for (let i = 0; i < 3; i++) await ask("/", { ...guesser, Authorization: `Bearer adj_guess${i}` });
    const withRightKey = await ask("/", { ...guesser, Authorization: `Bearer ${key}` });
    const entered = await enter(key, guesser);
    const socket = await openSocket({ ...guesser, Authorization: `Bearer ${key}` });
    const somebodyElse = await ask("/", { ...aPhone(), Authorization: `Bearer ${key}` });

    expect(withRightKey.status).toBe(429);
    expect(withRightKey.body).toContain("Too many wrong keys");
    expect(entered.status).toBe(429);
    expect(socket).toEqual({ status: 429 });
    expect(somebodyElse.status).toBe(200);
  });

  it("should count who guesses by the address that Tailscale added, which can't be made up", async () => {
    const key = generateApiKey("phone");
    const guesser = aPhone()["X-Forwarded-For"]!;

    // Tailscale adds the real address at the end, after whatever the request said.
    for (let i = 0; i < 3; i++) {
      await ask("/", { "X-Forwarded-For": `10.0.0.${i}, ${guesser}`, Authorization: `Bearer adj_guess${i}` });
    }

    expect((await ask("/", { "X-Forwarded-For": guesser, Authorization: `Bearer ${key}` })).status).toBe(429);
  });

  it("should never write a key into the log", async () => {
    const key = generateApiKey("phone");

    await ask("/", { ...aPhone(), Authorization: "Bearer adj_wrongguess" });
    await enter("adj_wrongguess", aPhone());
    await ask("/", { ...aPhone(), Authorization: `Bearer ${key}` });

    const logged = JSON.stringify(vi.mocked(logWarn).mock.calls);
    expect(logged).toContain("refused");
    expect(logged).not.toContain("wrongguess");
    expect(logged).not.toContain(key.slice(4, 16));
  });

  it("should send a browser that came from a link elsewhere once more, so that its cookie comes along", async () => {
    generateApiKey("phone");

    const fromLink = await ask("/tasks", { ...aPhone(), "Sec-Fetch-Site": "cross-site", "Sec-Fetch-Mode": "navigate" });
    const typedIn = await ask("/tasks", { ...aPhone(), "Sec-Fetch-Site": "none", "Sec-Fetch-Mode": "navigate" });

    expect(fromLink.body).toContain("location.replace(location.href)");
    expect(typedIn.body).not.toContain("location.replace");
  });
});
