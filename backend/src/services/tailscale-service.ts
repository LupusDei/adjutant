/**
 * The address at which your other devices reach Adjutant, such as your phone.
 *
 * Tailscale (https://tailscale.com) connects your devices with each other. `tailscale serve` then
 * gives the gate on this computer an address that only they can open, and the gate wants an access
 * key before it lets them through to the web app (access-gate.ts).
 */

import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { gatePort, webAppPort } from "./access-gate.js";

const run = promisify(execFile);

/** What we need of `tailscale serve status --json`. The keys of Web are like "my-mac.tail1234.ts.net:443". */
interface ServeStatus {
  Web?: Record<string, { Handlers?: Record<string, { Proxy?: string }> }>;
}

export interface DevicesAddress {
  url: string;
  /** False while Tailscale still leads straight to the web app, where nobody asks for a key. */
  viaGate: boolean;
}

/** The address, or null as long as Tailscale isn't there or serves neither the gate nor the web app. */
export async function devicesAddress(): Promise<DevicesAddress | null> {
  try {
    const { stdout } = await run("tailscale", ["serve", "status", "--json"], { timeout: 5000 });
    const { Web = {} } = JSON.parse(stdout) as ServeStatus;
    const leadingTo = (port: number) =>
      Object.entries(Web).find(([, { Handlers }]) => Handlers?.["/"]?.Proxy?.endsWith(`:${port}`))?.[0];
    const gate = leadingTo(gatePort());
    const webApp = leadingTo(webAppPort());
    const address = gate ?? webApp;
    return address ? { url: new URL(`https://${address}`).origin, viaGate: gate !== undefined } : null;
  } catch {
    return null;
  }
}
