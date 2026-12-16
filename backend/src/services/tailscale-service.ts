/**
 * The address at which your other devices reach Adjutant, such as your phone.
 *
 * Tailscale (https://tailscale.com) connects your devices with each other. `tailscale serve` then
 * gives the web app on this computer an address that only they can open.
 */

import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

/** What we need of `tailscale serve status --json`. The keys of Web are like "my-mac.tail1234.ts.net:443". */
interface ServeStatus {
  Web?: Record<string, { Handlers?: Record<string, { Proxy?: string }> }>;
}

/** The address, or null as long as Tailscale isn't there or doesn't serve the web app. */
export async function devicesAddress(): Promise<string | null> {
  const webPort = process.env["ADJUTANT_FRONTEND_PORT"] || process.env["VITE_PORT"] || "4200";
  try {
    const { stdout } = await run("tailscale", ["serve", "status", "--json"], { timeout: 5000 });
    const { Web = {} } = JSON.parse(stdout) as ServeStatus;
    const ours = Object.entries(Web).find(([, { Handlers }]) => Handlers?.["/"]?.Proxy?.endsWith(`:${webPort}`));
    return ours ? new URL(`https://${ours[0]}`).origin : null;
  } catch {
    return null;
  }
}
