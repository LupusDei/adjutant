/**
 * Test servers that ask for any free port get one on 127.0.0.1 only.
 *
 * supertest starts the app with `listen(0)`, which listens on every address (`::`), and then
 * sends its request to 127.0.0.1. macOS may give such a server a port on which another program
 * already listens at 127.0.0.1, as Claude Code does on this Mac, and the request goes to that
 * program instead. Tests then failed now and then with a 404 or a 401 that came from somewhere
 * else.
 *
 * A server that listens on 127.0.0.1 itself never gets a port that is taken there. Servers that
 * name an address keep it.
 */
import { createRequire } from "node:module";
import { Server } from "node:net";

const PATCHED = Symbol.for("adjutant.tests.listenOnLoopback");
type Listen = (...args: unknown[]) => Server;

// Safe: `listen` is Server.prototype.listen itself, and the mark is our own.
const server = Server.prototype as unknown as { listen: Listen; [PATCHED]?: boolean };

if (!server[PATCHED]) {
  server[PATCHED] = true;

  const listen = server.listen;
  server.listen = function listenOnLoopback(this: Server, ...args: unknown[]): Server {
    const [port, second] = args;
    const anyPort = port === undefined || port === 0 || typeof port === "function";
    // listen(), listen(callback), listen(0) and listen(0, callback): no address was asked for.
    if (anyPort && typeof second !== "string" && typeof second !== "number") {
      const callback = [port, second].find((arg) => typeof arg === "function");
      return listen.call(this, 0, "127.0.0.1", ...(callback ? [callback] : []));
    }
    return listen.apply(this, args);
  };

  // With an address, a server is only listening a moment later, and supertest asks for its port
  // at once. So it waits for it before it sends the request.
  interface SupertestTest {
    url: string;
    _server?: Server;
    serverAddress(app: Server, path: string): string;
    end(callback?: unknown): unknown;
  }
  // Safe: supertest's Test class, whose two methods are replaced by ones with the same signatures.
  const Test = (createRequire(import.meta.url)("supertest") as { Test: { prototype: SupertestTest } }).Test;
  const { serverAddress, end } = Test.prototype;
  const startedFor = new WeakMap<SupertestTest, { app: Server; path: string }>();

  Test.prototype.serverAddress = function (this: SupertestTest, app: Server, path: string): string {
    if (app.address() !== null) return serverAddress.call(this, app, path);
    this._server = app.listen(0);
    startedFor.set(this, { app, path });
    return `http://127.0.0.1${path}`;
  };

  Test.prototype.end = function (this: SupertestTest, callback?: unknown): unknown {
    const started = startedFor.get(this);
    if (started === undefined || started.app.listening) {
      if (started !== undefined) this.url = serverAddress.call(this, started.app, started.path);
      return end.call(this, callback);
    }
    started.app.once("listening", () => {
      this.url = serverAddress.call(this, started.app, started.path);
      end.call(this, callback);
    });
    return this;
  };
}
