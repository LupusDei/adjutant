/**
 * Keeps other websites out.
 *
 * There is no login unless you create an API key, so everything depends on who can reach the
 * server. It only listens on this computer, and Tailscale adds your own devices. That leaves the
 * browser: any website you have open can send requests to programs on your computer. It can't hide
 * that, though, because the browser says from which page a request comes (Origin) and which address
 * it was sent to (Host). The web app passes both on as they are.
 */

import type { IncomingHttpHeaders } from "node:http";
import { isIP } from "node:net";

import cors from "cors";
import type { RequestHandler } from "express";

import { hasApiKeys } from "../services/api-key-service.js";
import { logWarn } from "../utils/logger.js";
import { forbidden } from "../utils/responses.js";

/** Published pages, and what checks a signature of its own. */
const FOR_EVERYBODY = ["/p/", "/a/", "/api/webhooks/", "/health"];

/** What is answered without an API key even if there is one. */
const WITHOUT_KEY = ["/mcp", "/hooks/", "/avatar", "/api/terminal/stream"];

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

/**
 * Whether a request may be answered, or a WebSocket opened.
 *
 * @param path without the query
 */
export function mayAnswer(path: string, headers: IncomingHttpHeaders): boolean {
  if (isOneOf(FOR_EVERYBODY, path)) return true;
  if (hasApiKeys() && !isOneOf(WITHOUT_KEY, path)) return true;

  const { host, origin } = headers;
  const address = parse(`http://${host ?? ""}`);
  const isOwnPage = origin === undefined || parse(origin)?.host === address?.host;
  // Tailscale can also open an address to everybody. It marks what comes in that way.
  const isFromInternet = headers["tailscale-funnel-request"] !== undefined;
  if (address && isOwnName(address.hostname) && isOwnPage && !isFromInternet) return true;

  logWarn("refused a request from outside", { path, host, origin });
  return false;
}

const anyWebsite = cors();

export const ownPagesOnly: RequestHandler = (req, res, next) => {
  if (!mayAnswer(req.path, req.headers)) {
    res.status(403).json(forbidden("Without an API key, Adjutant only answers its own web app, at localhost, an IP address or a Tailscale name"));
    return;
  }
  // The key is what protects Adjutant then, so a web app that runs somewhere else may ask too.
  if (hasApiKeys()) anyWebsite(req, res, next);
  else next();
};
