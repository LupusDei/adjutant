/** The test servers that take any free port, as supertest's do (tests/setup/listen-on-loopback.ts). */
import { createServer, type AddressInfo, type Server } from "node:net";

import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it } from "vitest";

const servers: Server[] = [];

function listening(start: (server: Server, ready: () => void) => void): Promise<AddressInfo> {
  const server = createServer();
  servers.push(server);
  return new Promise((done) => {
    start(server, () => { done(server.address() as AddressInfo); });
  });
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise((done) => server.close(done))));
});

describe("a test server on any free port", () => {
  it("should listen on 127.0.0.1 only, where supertest sends its requests", async () => {
    expect((await listening((server, ready) => server.listen(0, ready))).address).toBe("127.0.0.1");
    expect((await listening((server, ready) => server.listen(ready))).address).toBe("127.0.0.1");
    expect((await listening((server, ready) => { server.once("listening", ready).listen(0); })).address).toBe("127.0.0.1");
    expect((await listening((server, ready) => { server.once("listening", ready).listen(); })).address).toBe("127.0.0.1");
  });

  it("should keep an address that a test asks for", async () => {
    expect((await listening((server, ready) => server.listen(0, "::", ready))).address).toBe("::");
  });

  it("should still answer supertest", async () => {
    const app = express().get("/", (_req, res) => { res.send("here"); });

    const res = await request(app).get("/");

    expect(res.text).toBe("here");
  });
});
