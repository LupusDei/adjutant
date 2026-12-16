// @vitest-environment node
/**
 * The web app's server only takes connections that this computer makes to itself. Real servers and
 * real connections: one to the loopback address, as the browser here and the gate make them, and
 * one to the address that this computer has in the Wi-Fi, which is where everybody else knocks.
 */
import { createServer, request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { networkInterfaces } from "node:os";

import { afterEach, describe, expect, it } from "vitest";

import { isLoopback, onlyThisComputer } from "../../../server/only-this-computer";

let server: Server;

/** Listens on every address, both IPv4 and IPv6, as the web app does. */
async function startServer(): Promise<number> {
  server = createServer((_req, res) => { res.end("adjutant"); });
  onlyThisComputer(server);
  await new Promise<void>((ready) => server.listen(0, ready));
  return (server.address() as AddressInfo).port;
}

afterEach(async () => {
  await new Promise((done) => server.close(done));
});

function answers(host: string, port: number): Promise<boolean> {
  return new Promise((done) => {
    const req = request({ host, port, path: "/" }, (res) => {
      res.resume();
      done(res.statusCode === 200);
    });
    req.once("error", () => { done(false); });
    req.end();
  });
}

describe("onlyThisComputer", () => {
  it("should answer over the loopback addresses, IPv4 and IPv6", async () => {
    const port = await startServer();

    expect(await answers("127.0.0.1", port)).toBe(true);
    expect(await answers("::1", port)).toBe(true);
  });

  it("should not answer at the address that this computer has in the network", async () => {
    const lan = Object.values(networkInterfaces()).flat().find((each) => each?.family === "IPv4" && !each.internal);
    if (!lan) return; // Not connected to any network.
    const port = await startServer();

    expect(await answers(lan.address, port)).toBe(false);
  });
});

describe("isLoopback", () => {
  it("should know the loopback addresses in every way that Node writes them", () => {
    for (const address of ["127.0.0.1", "127.1.2.3", "::1", "::ffff:127.0.0.1"]) {
      expect(isLoopback(address), address).toBe(true);
    }
    for (const address of ["192.168.1.20", "100.101.102.103", "::ffff:192.168.1.20", "fe80::1", "::", undefined]) {
      expect(isLoopback(address), String(address)).toBe(false);
    }
  });
});
