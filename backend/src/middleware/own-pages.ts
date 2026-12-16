/**
 * Decides who may talk to Adjutant.
 *
 * - **This computer** needs no key. The server only listens here, so a request that nobody passed
 *   on comes from the browser here, an agent or the command line.
 * - **Your other devices** come in through Tailscale and the gate, and need an access key
 *   (services/access.ts). While there is no key at all, they can't come in.
 * - **Other websites** are refused. Any website you have open can send requests to programs on
 *   your computer. It can't hide that, though, because the browser says from which page a request
 *   comes (Origin) and which address it was sent to (Host). The web app passes both on as they are.
 *   A website that knows a key may ask too, as long as it sends it.
 */

import type { IncomingHttpHeaders } from "node:http";
import { isIP } from "node:net";

import cors from "cors";
import type { RequestHandler } from "express";

import { hasApiKeys } from "../services/api-key-service.js";
import { logWarn } from "../utils/logger.js";
import { forbidden, unauthorized } from "../utils/responses.js";
import { bearerKey, hasValidKey, isFromAnotherDevice } from "../services/access.js";

/** Published pages, and what checks a signature of its own. */
const FOR_EVERYBODY = ["/p/", "/a/", "/api/webhooks/", "/health"];

/** What only Adjutant's own pages and programs may use, even with a key. */
const OWN_ONLY = ["/mcp", "/hooks/", "/avatar", "/api/terminal/stream", "/api/keys"];

function isOneOf(paths: string[], path: string): boolean {
  return paths.some((start) => path.startsWith(start));
}

function parse(address: string): URL | null {
  try {
    return new URL(address);
  } catch {
    return null;
  }
}

/**
 * Whether a name can only lead to your own devices. Any other name may belong to a website that
 * has it lead here, and the browser then takes Adjutant for a part of that website.
 * frontend/vite.config.ts has the same names.
 */
function isOwnName(name: string): boolean {
  return name === "localhost" || /\.(localhost|local|ts\.net)$/.test(name) || isIP(name.replace(/^\[|\]$/g, "")) !== 0;
}

/** Whether the request comes from Adjutant's own web app, or from a program, which names no page. */
function isOwnPage({ host, origin }: IncomingHttpHeaders): boolean {
  const address = parse(`http://${host ?? ""}`);
  const isSamePage = origin === undefined || parse(origin)?.host === address?.host;
  return address !== null && isOwnName(address.hostname) && isSamePage;
}

/**
 * - `yes`: answer it
 * - `needs-key`: another device that has shown no valid key
 * - `foreign`: another website, or the internet
 */
export type Verdict = "yes" | "needs-key" | "foreign";

/** @param path without the query */
export function judge(path: string, headers: IncomingHttpHeaders): Verdict {
  if (isOneOf(FOR_EVERYBODY, path)) return "yes";
  // Tailscale can also open an address to everybody. It marks what comes in that way.
  if (headers["tailscale-funnel-request"] !== undefined) return "foreign";

  const isFromElsewhere = isFromAnotherDevice(headers);
  // Making and revoking keys is only for this computer, so that a key can't make more of them.
  if (isFromElsewhere && path.startsWith("/api/keys")) return "foreign";
  if (isFromElsewhere && !hasValidKey(headers)) return "needs-key";
  if (isOwnPage(headers)) return "yes";
  if (bearerKey(headers) !== null && hasValidKey(headers) && !isOneOf(OWN_ONLY, path)) return "yes";
  return "foreign";
}

/** Whether a request may be answered, or a WebSocket opened. */
export function mayAnswer(path: string, headers: IncomingHttpHeaders): boolean {
  const verdict = judge(path, headers);
  if (verdict !== "yes") logWarn("refused a request", { path, verdict, host: headers.host, origin: headers.origin });
  return verdict === "yes";
}

const anyWebsite = cors();

export const ownPagesOnly: RequestHandler = (req, res, next) => {
  const verdict = judge(req.path, req.headers);
  if (verdict === "yes") {
    // A web app that runs somewhere else may ask, if it has a key.
    if (hasApiKeys()) anyWebsite(req, res, next);
    else next();
    return;
  }

  // Before a website sends a key, the browser asks whether it may. The question carries no key,
  // and the answer gives nothing away.
  if (verdict === "foreign" && req.method === "OPTIONS" && hasApiKeys() && !isOneOf(OWN_ONLY, req.path)) {
    anyWebsite(req, res, next);
    return;
  }
  logWarn("refused a request", { path: req.path, verdict, host: req.headers.host, origin: req.headers.origin });
  if (verdict === "needs-key") {
    res.status(401).json(unauthorized("This needs an access key, and none or a wrong one came with the request"));
    return;
  }
  res.status(403).json(forbidden("Without an API key, Adjutant only answers its own web app, at localhost, an IP address or a Tailscale name"));
};
