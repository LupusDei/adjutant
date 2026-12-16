/**
 * The public address of the pages you have published: an ngrok tunnel, which scripts/tunnel.sh
 * opens. It leads to routes/public-pages.ts and to nothing else of Adjutant.
 *
 * `npm run dev` and launchd open it without us. ngrok says which tunnels there are, so we find
 * that one too, but we only stop what we have started.
 */

import { spawn, type ChildProcess } from "child_process";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { fail, ok, type ServiceResult } from "../types/service-result.js";

const SCRIPT = fileURLToPath(new URL("../../../scripts/tunnel.sh", import.meta.url));

/** Where ngrok says which tunnels it has open on this computer. */
const NGROK_TUNNELS = "http://127.0.0.1:4040/api/tunnels";

export interface TunnelStatus {
  state: "stopped" | "starting" | "running" | "error";
  publicUrl?: string;
  error?: string;
  /** Only then can it be stopped from here. */
  startedHere: boolean;
}

/** The tunnel that we have started. */
let tunnel: ChildProcess | null = null;
let problem: string | null = null;

/** The port with the published pages: the one after that of the API, unless it is set. */
export function publicPagesPort(): number {
  return Number(process.env["ADJUTANT_PUBLIC_PORT"] || Number(process.env["PORT"] || 4201) + 1);
}

/** The address that ngrok gave the published pages, if there is a tunnel to them. */
export async function tunnelAddress(): Promise<string | null> {
  try {
    const answer = await fetch(NGROK_TUNNELS, { signal: AbortSignal.timeout(2000) });
    const { tunnels } = (await answer.json()) as { tunnels: { public_url: string; config: { addr: string } }[] };
    // Other projects have tunnels too.
    const ours = tunnels.filter(({ config }) => config.addr.endsWith(`:${publicPagesPort()}`));
    return (ours.find(({ public_url }) => public_url.startsWith("https:")) ?? ours[0])?.public_url ?? null;
  } catch {
    return null;
  }
}

export async function getStatus(): Promise<TunnelStatus> {
  const publicUrl = await tunnelAddress();
  const startedHere = tunnel !== null;
  if (publicUrl) return { state: "running", publicUrl, startedHere };
  if (startedHere) return { state: "starting", startedHere };
  return problem ? { state: "error", error: problem, startedHere } : { state: "stopped", startedHere };
}

let endsTogether = false;

/** Otherwise the tunnel would go on without us, and couldn't be stopped from the settings any more. */
function endTogether(): void {
  if (endsTogether) return;
  endsTogether = true;
  process.once("exit", () => tunnel?.kill());
  for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"] as const) {
    process.once(signal, () => {
      tunnel?.kill();
      process.kill(process.pid, signal);
    });
  }
}

export async function startTunnel(): Promise<ServiceResult<TunnelStatus>> {
  const { state } = await getStatus();
  if (state === "running" || state === "starting") return fail("ALREADY_RUNNING", "The public address is already open");

  endTogether();
  const started = spawn(SCRIPT, { stdio: ["ignore", "ignore", "pipe"] });
  tunnel = started;
  problem = null;
  let complaint = "";
  started.stderr.on("data", (text: Buffer) => { complaint = text.toString().trim() || complaint; });
  const ended = (reason: string): void => {
    if (tunnel !== started) return;
    tunnel = null;
    problem = complaint || reason;
  };
  started.once("error", (err) => { ended(err.message); });
  started.once("close", (code) => { ended(`ngrok ended with code ${code}`); });

  for (let i = 0; i < 40 && tunnel === started; i++) {
    const publicUrl = await tunnelAddress();
    if (publicUrl) return ok({ state: "running", publicUrl, startedHere: true });
    await wait(250);
  }
  started.kill();
  ended("ngrok didn't say which address it got");
  const { error = "ngrok didn't start" } = await getStatus();
  return fail("START_FAILED", error);
}

export async function stopTunnel(): Promise<ServiceResult<TunnelStatus>> {
  if (!tunnel) {
    return (await tunnelAddress())
      ? fail("NOT_STARTED_HERE", "The public address was opened when Adjutant started, and has to be closed there")
      : fail("ALREADY_STOPPED", "The public address is already closed");
  }
  const stopping = tunnel;
  tunnel = null;
  const stopped = new Promise((done) => stopping.once("close", done));
  stopping.kill();
  await stopped;
  return ok({ state: "stopped", startedHere: false });
}
