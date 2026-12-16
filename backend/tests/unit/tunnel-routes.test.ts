import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { tunnelRouter } from "../../src/routes/tunnel.js";
import { getStatus, startTunnel, stopTunnel } from "../../src/services/tunnel-service.js";
import { devicesAddress } from "../../src/services/tailscale-service.js";

vi.mock("../../src/services/tunnel-service.js", () => ({ getStatus: vi.fn(), startTunnel: vi.fn(), stopTunnel: vi.fn() }));
vi.mock("../../src/services/tailscale-service.js", () => ({ devicesAddress: vi.fn() }));

const app = express();
app.use("/api/tunnel", tunnelRouter);

const refused = (code: string, message: string) => ({ success: false, error: { code, message } });

describe("the addresses of Adjutant", () => {
  beforeEach(() => {
    vi.mocked(devicesAddress).mockResolvedValue(null);
  });

  it("should be the one for everybody and the one for the user's own devices", async () => {
    const tunnel = { state: "running" as const, publicUrl: "https://shop.ngrok.app", startedHere: false };
    vi.mocked(getStatus).mockResolvedValue(tunnel);
    vi.mocked(devicesAddress).mockResolvedValue({ url: "https://my-mac.tail1234.ts.net:8443", viaGate: true });

    const answer = await request(app).get("/api/tunnel/status");

    expect(answer.body.data).toEqual({ ...tunnel, gatePort: 4203, devicesUrl: "https://my-mac.tail1234.ts.net:8443", devicesViaGate: true });
  });

  it("should not be there as long as nothing is set up", async () => {
    vi.mocked(getStatus).mockResolvedValue({ state: "stopped", startedHere: false });

    expect((await request(app).get("/api/tunnel/status")).body.data).toEqual({ state: "stopped", startedHere: false, gatePort: 4203 });
  });

  it("should say why the public address can't be opened or closed", async () => {
    vi.mocked(startTunnel).mockResolvedValue(refused("START_FAILED", "ngrok is not installed"));
    vi.mocked(stopTunnel).mockResolvedValue(refused("NOT_STARTED_HERE", "The tunnel belongs to the server"));

    const started = await request(app).post("/api/tunnel/start");
    const stopped = await request(app).post("/api/tunnel/stop");

    expect(started.status).toBe(500);
    expect(started.body.error.message).toBe("ngrok is not installed");
    expect(stopped.status).toBe(409);
    expect(stopped.body.error.message).toBe("The tunnel belongs to the server");
  });
});
