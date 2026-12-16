/**
 * The access key in front of the API.
 *
 * Requests from this computer need none: the web app here, the `adjutant` command and the agents.
 * Those from your other devices, which Tailscale and the gate pass on, need a valid one, as
 * `Authorization: Bearer <key>` or in the gate's cookie (services/access.ts). own-pages.ts decides the same
 * for every path. This is the same rule once more, in front of the API, in case the order in which
 * they are mounted ever changes.
 */

import type { RequestHandler } from "express";
import { validateApiKey } from "../services/api-key-service.js";
import { unauthorized } from "../utils/responses.js";
import { logWarn } from "../utils/logger.js";
import { bearerKey, hasValidKey, isFromAnotherDevice } from "../services/access.js";

/** Published pages and the health check, which are for everybody. */
const FOR_EVERYBODY = ["/p/", "/a/"];

export const apiKeyAuth: RequestHandler = (req, res, next) => {
  if (req.path === "/health" || FOR_EVERYBODY.some((prefix) => req.path.startsWith(prefix))) {
    next();
    return;
  }
  if (!isFromAnotherDevice(req.headers) || hasValidKey(req.headers)) {
    next();
    return;
  }

  // Which address it came from, but nothing of the key.
  logWarn("request rejected: no valid access key", { path: req.path, method: req.method, ip: req.ip });
  res.status(401).json(unauthorized("This needs an access key, and none or a wrong one came with the request"));
};

/**
 * Fail-closed API key requirement for individually sensitive routes (adj-4lp30).
 *
 * {@link apiKeyAuth} lets everything from this computer through, and it used to let everything
 * through while there was no key at all. That is what once left POST /api/bridge/tool — a read
 * surface over the whole fleet, returning channel titles, member lists and message bodies —
 * answering anonymous requests from the public internet. Being mounted behind apiKeyAuth bought
 * it nothing.
 *
 * This guard never opens. A route wearing it requires a valid key whether or not the server has
 * any configured, so "we never provisioned a key" can never silently mean "everyone is welcome".
 *
 * Responses are a uniform 401 for missing, malformed, and invalid keys alike — an attacker must
 * not be able to tell from the outside whether the server has keys configured at all.
 *
 * Apply it per-route rather than to a whole router: sibling routes may be intentionally reachable
 * (POST /api/bridge/session is how the web voice path starts), and blanket-gating them would trade
 * a security fix for an outage.
 */
export const requireApiKey: RequestHandler = (req, res, next) => {
  const token = bearerKey(req.headers);

  if (token === null || !validateApiKey(token)) {
    logWarn("request rejected: route requires an API key (fail-closed)", {
      path: req.path,
      method: req.method,
      ip: req.ip,
      presented: token !== null,
    });
    res.status(401).json(unauthorized("API key required"));
    return;
  }

  next();
};
