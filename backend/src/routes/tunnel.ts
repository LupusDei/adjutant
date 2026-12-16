/**
 * How others and your own devices reach Adjutant.
 *
 * GET  /api/tunnel/status - The public address of published pages, and the address for your devices
 * POST /api/tunnel/start  - Open the public address
 * POST /api/tunnel/stop   - Close it again
 */

import { Router, type Response } from "express";

import { gatePort } from "../services/access-gate.js";
import { devicesAddress } from "../services/tailscale-service.js";
import { getStatus, startTunnel, stopTunnel, type TunnelStatus } from "../services/tunnel-service.js";
import type { ServiceResult } from "../types/service-result.js";
import { success, conflict, internalError } from "../utils/responses.js";

export const tunnelRouter = Router();

/** What can't be done because of how things are, and not because something failed. */
const CONFLICTS = ["ALREADY_RUNNING", "ALREADY_STOPPED", "NOT_STARTED_HERE"];

function answer(res: Response, result: ServiceResult<TunnelStatus>): void {
  if (result.success) {
    res.json(success(result.data));
    return;
  }
  const { code = "", message = "The tunnel doesn't answer" } = result.error ?? {};
  if (CONFLICTS.includes(code)) res.status(409).json(conflict(message));
  else res.status(500).json(internalError(message));
}

tunnelRouter.get("/status", async (_req, res) => {
  const [tunnel, devices] = await Promise.all([getStatus(), devicesAddress()]);
  // The gate's port is for the command that sets Tailscale up.
  res.json(success({ ...tunnel, gatePort: gatePort(), ...(devices && { devicesUrl: devices.url, devicesViaGate: devices.viaGate }) }));
});

tunnelRouter.post("/start", async (_req, res) => {
  answer(res, await startTunnel());
});

tunnelRouter.post("/stop", async (_req, res) => {
  answer(res, await stopTunnel());
});
