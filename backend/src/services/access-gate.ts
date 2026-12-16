/**
 * The gate: how your other devices reach the web app, with an access key.
 *
 * Tailscale brings your devices to this computer, but anybody you share your Tailscale network
 * with would come along. So `tailscale serve` leads to this gate instead of straight to the web app.
 * It listens on this computer only, and passes a request on to the web app (and through it to the
 * API) only if it shows a valid key:
 *
 * - the iPhone app sends `Authorization: Bearer <key>`;
 * - a browser enters the key once on the page below, and then sends it in a cookie that its
 *   scripts can't read and that no other website can make it send.
 *
 * Everything else gets that page and nothing more, also while there is no key at all. Who guesses
 * wrong too often has to wait. The backend checks the key once more (middleware/own-pages.ts),
 * because the gate says in X-Forwarded-For that it passed the request on for another device.
 */

import { Agent, createServer, request as forward, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { connect, type Socket } from "node:net";

import { logWarn } from "../utils/index.js";
import { bearerKey, cookieKey, hasValidKey, KEY_COOKIE } from "./access.js";
import { validateApiKey } from "./api-key-service.js";

/** Where the page sends the key. The web app has nothing at this path. */
const KEY_PATH = "/_gate/key";

/** The gate's port: two after that of the API, unless it is set. */
export function gatePort(): number {
  return Number(process.env["ADJUTANT_GATE_PORT"] || Number(process.env["PORT"] || 4201) + 2);
}

/** The port of the web app, which the gate passes requests on to. */
export function webAppPort(): number {
  return Number(process.env["ADJUTANT_FRONTEND_PORT"] || process.env["VITE_PORT"] || 4200);
}

export interface GateOptions {
  webPort: number;
  /** Wrong keys that one device may try before it has to wait. */
  tries?: number;
  /** How long it then has to wait, in milliseconds. */
  lockout?: number;
}

// ============================================================================
// Wrong guesses
// ============================================================================

interface Guesses {
  wrong: number;
  lockedUntil: number;
}

/**
 * Who sent the request. Tailscale passes every request on from this computer and adds the address
 * of the device at the end of X-Forwarded-For, after whatever the request said there itself.
 */
function senderOf(req: IncomingMessage): string {
  const passedOnFor = String(req.headers["x-forwarded-for"] ?? "").split(",").map((part) => part.trim());
  return passedOnFor.at(-1) || req.socket.remoteAddress || "unknown";
}

function createGuessCounter(tries: number, lockout: number) {
  const bySender = new Map<string, Guesses>();
  return {
    /** How many minutes the sender still has to wait, or 0. */
    minutesToWait(sender: string): number {
      const left = (bySender.get(sender)?.lockedUntil ?? 0) - Date.now();
      return left > 0 ? Math.ceil(left / 60_000) : 0;
    },
    wrong(sender: string): void {
      // Somebody who tries many addresses doesn't get to fill the memory.
      if (bySender.size > 10_000) bySender.clear();
      const guesses = bySender.get(sender) ?? { wrong: 0, lockedUntil: 0 };
      guesses.wrong += 1;
      if (guesses.wrong >= tries) {
        guesses.wrong = 0;
        guesses.lockedUntil = Date.now() + lockout;
      }
      bySender.set(sender, guesses);
    },
    right(sender: string): void {
      bySender.delete(sender);
    },
  };
}

// ============================================================================
// The page that asks for the key
// ============================================================================

function escape(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** Only a path of this address, so that the page can't send the browser elsewhere. */
function ownPath(next: string | null): string {
  return next && next.startsWith("/") && !next.startsWith("//") && !next.includes("\\") ? next : "/";
}

interface PageOptions {
  next: string;
  problem?: string;
  /** Load the page once more, now with the cookie. */
  again?: boolean;
}

function page({ next, problem, again }: PageOptions): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Adjutant</title>
<style>
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #050805; color: #20c20e;
         font: 16px/1.5 ui-monospace, Menlo, monospace; }
  main { width: min(26rem, 90vw); }
  h1 { font-size: 1.25rem; letter-spacing: 0.2em; text-shadow: 0 0 8px #20c20e; }
  input, button { font: inherit; color: inherit; background: #0a140a; border: 1px solid #20c20e; padding: 0.5rem; }
  input { width: 100%; box-sizing: border-box; margin: 0.5rem 0; }
  button { cursor: pointer; }
  .problem { color: #ffb000; }
  .hint { color: #158a09; font-size: 0.875rem; }
</style>
</head>
<body>
<main>
<h1>ADJUTANT</h1>
<p>This address needs an access key.</p>
<form method="post" action="${KEY_PATH}">
  <input type="hidden" name="next" value="${escape(next)}">
  <label>ACCESS KEY<input type="password" name="key" autocomplete="current-password" autofocus required placeholder="adj_…"></label>
  <button type="submit">OPEN</button>
</form>
${problem ? `<p class="problem" role="alert">${escape(problem)}</p>` : ""}
<p class="hint">Make one on the Mac where Adjutant runs: in Settings, under Access Keys, or with <code>adjutant keys create</code>.</p>
</main>
${again ? "<script>location.replace(location.href)</script>" : ""}
</body>
</html>
`;
}

const PAGE_HEADERS = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'",
  "WWW-Authenticate": 'Bearer realm="Adjutant"',
};

/** Forgets the key in the cookie. The same flags as when it was set, or browsers keep it. */
const FORGET_COOKIE = `${KEY_COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict`;

function keepCookie(key: string): string {
  return `${KEY_COOKIE}=${key}; Path=/; Max-Age=31536000; HttpOnly; Secure; SameSite=Strict`;
}

// ============================================================================
// Passing requests on
// ============================================================================

/** Headers about this one connection, which are not passed on. */
const HOP_BY_HOP = new Set(["connection", "keep-alive", "proxy-connection", "upgrade"]);

/** X-Forwarded-For with this connection added, so that the backend knows it was passed on. */
function forwardedFor(req: IncomingMessage): string {
  const before = req.headers["x-forwarded-for"];
  const here = req.socket.remoteAddress?.replace(/^::ffff:/, "") ?? "unknown";
  return before ? `${String(before)}, ${here}` : here;
}

function headersToPass(req: IncomingMessage): Record<string, string | string[]> {
  const headers: Record<string, string | string[]> = {};
  for (const [name, value] of Object.entries(req.headers)) {
    if (value !== undefined && !HOP_BY_HOP.has(name)) headers[name] = value;
  }
  headers["x-forwarded-for"] = forwardedFor(req);
  return headers;
}

export function createAccessGate({ webPort, tries = 10, lockout = 15 * 60_000 }: GateOptions): Server {
  const guesses = createGuessCounter(tries, lockout);
  // As in frontend/vite.config.ts: a new connection for every request would flood the ports.
  const agent = new Agent({ keepAlive: true, maxSockets: 64 });

  /** Notes a wrong key, without the key. */
  function refuse(req: IncomingMessage, reason: string): void {
    const sender = senderOf(req);
    if (reason === "wrong key") guesses.wrong(sender);
    logWarn("access gate refused a request", { path: (req.url ?? "").split("?")[0], sender, reason });
  }

  function answerWithPage(res: ServerResponse, status: number, options: PageOptions, extra: Record<string, string> = {}): void {
    res.writeHead(status, { ...PAGE_HEADERS, ...extra });
    res.end(page(options));
  }

  function passOn(req: IncomingMessage, res: ServerResponse): void {
    const onward = forward(
      { host: "127.0.0.1", port: webPort, method: req.method, path: req.url, headers: headersToPass(req), agent },
      (answer) => {
        const headers = Object.fromEntries(Object.entries(answer.headers).filter(([name]) => !HOP_BY_HOP.has(name)));
        res.writeHead(answer.statusCode ?? 502, headers);
        answer.pipe(res);
      },
    );
    onward.on("error", () => {
      if (!res.headersSent) res.writeHead(502, { "Content-Type": "text/plain" });
      res.end("The web app of Adjutant doesn't answer.");
    });
    // Live updates go on until the device leaves.
    res.on("close", () => { if (!res.writableFinished) onward.destroy(); });
    req.pipe(onward);
  }

  function readKeyForm(req: IncomingMessage): Promise<URLSearchParams> {
    return new Promise((done) => {
      let body = "";
      req.on("data", (chunk: Buffer) => {
        body += chunk.toString();
        if (body.length > 4096) req.destroy();
      });
      req.on("end", () => { done(new URLSearchParams(body)); });
      req.on("error", () => { done(new URLSearchParams()); });
    });
  }

  async function takeKey(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const form = await readKeyForm(req);
    const next = ownPath(form.get("next"));
    const key = form.get("key")?.trim() ?? "";
    if (validateApiKey(key)) {
      guesses.right(senderOf(req));
      res.writeHead(303, { Location: next, "Set-Cookie": keepCookie(key), "Cache-Control": "no-store" });
      res.end();
      return;
    }
    refuse(req, "wrong key");
    answerWithPage(res, 401, { next, problem: "That key is not right." });
  }

  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://gate");
    const wait = guesses.minutesToWait(senderOf(req));
    if (wait > 0) {
      refuse(req, "too many wrong keys");
      const problem = `Too many wrong keys. Try again in ${wait} minute${wait === 1 ? "" : "s"}.`;
      answerWithPage(res, 429, { next: "/", problem }, { "Retry-After": String(wait * 60) });
      return;
    }

    if (url.pathname === KEY_PATH && req.method === "POST") {
      void takeKey(req, res);
      return;
    }

    if (hasValidKey(req.headers)) {
      guesses.right(senderOf(req));
      passOn(req, res);
      return;
    }

    const hadCookie = cookieKey(req.headers) !== null;
    refuse(req, bearerKey(req.headers) !== null || hadCookie ? "wrong key" : "no key");
    // A browser doesn't send a SameSite=Strict cookie when a link on another website led here.
    // Loading the page again from here does.
    const again = req.headers["sec-fetch-site"] === "cross-site" && req.headers["sec-fetch-mode"] === "navigate";
    answerWithPage(res, 401, { next: ownPath(req.url ?? "/"), again }, hadCookie ? { "Set-Cookie": FORGET_COOKIE } : {});
  });

  server.on("upgrade", (req: IncomingMessage, socket: Socket, head: Buffer) => {
    socket.on("error", () => { socket.destroy(); });
    const wait = guesses.minutesToWait(senderOf(req));
    if (wait > 0 || !hasValidKey(req.headers)) {
      refuse(req, wait > 0 ? "too many wrong keys" : bearerKey(req.headers) ?? cookieKey(req.headers) ? "wrong key" : "no key");
      socket.end(`HTTP/1.1 ${wait > 0 ? "429 Too Many Requests" : "401 Unauthorized"}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
      return;
    }

    guesses.right(senderOf(req));
    const onward = connect(webPort, "127.0.0.1", () => {
      const lines = [`${req.method ?? "GET"} ${req.url ?? "/"} HTTP/1.1`];
      for (let i = 0; i < req.rawHeaders.length; i += 2) {
        const name = req.rawHeaders[i] ?? "";
        if (name.toLowerCase() !== "x-forwarded-for") lines.push(`${name}: ${req.rawHeaders[i + 1] ?? ""}`);
      }
      lines.push(`X-Forwarded-For: ${forwardedFor(req)}`);
      onward.write(`${lines.join("\r\n")}\r\n\r\n`);
      if (head.length > 0) onward.write(head);
      onward.pipe(socket);
      socket.pipe(onward);
    });
    onward.on("error", () => { socket.destroy(); });
    onward.on("close", () => { socket.destroy(); });
    socket.on("close", () => { onward.destroy(); });
  });

  return server;
}
