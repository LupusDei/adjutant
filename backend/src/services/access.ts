/**
 * Who is asking: this computer, or one of your other devices.
 *
 * Adjutant only listens on this computer. Your other devices come in through Tailscale, which
 * runs here too and passes their requests on to the gate (services/access-gate.ts), which wants
 * an access key. Both say whom they pass a request on for, in X-Forwarded-For. A request without
 * such a header was sent on this computer: by the browser here, by an agent or by the command
 * line. Those need no key.
 *
 * Something on this computer could add such a header to a request, but then it only has to show
 * a key it doesn't need, so that gains it nothing.
 */

import type { IncomingHttpHeaders } from "node:http";

import { validateApiKey } from "./api-key-service.js";

/** The cookie in which the gate keeps the key for a browser. */
export const KEY_COOKIE = "adjutant_key";

/** What Tailscale and the gate add to a request that they pass on. */
const PASSED_ON = ["x-forwarded-for", "forwarded", "tailscale-user-login", "tailscale-funnel-request"];

export function isFromAnotherDevice(headers: IncomingHttpHeaders): boolean {
  return PASSED_ON.some((name) => headers[name] !== undefined);
}

/** The key in `Authorization: Bearer <key>`, as the iPhone app sends it. */
export function bearerKey(headers: IncomingHttpHeaders): string | null {
  return /^Bearer\s+(\S+)$/i.exec(headers.authorization ?? "")?.[1] ?? null;
}

/** The key in the cookie that the gate gave a browser. */
export function cookieKey(headers: IncomingHttpHeaders): string | null {
  for (const part of (headers.cookie ?? "").split(";")) {
    const [name, ...value] = part.trim().split("=");
    // Keys are letters and digits, so they are never encoded.
    if (name === KEY_COOKIE) return value.join("=");
  }
  return null;
}

/** Whether the request shows a valid access key, in either place. */
export function hasValidKey(headers: IncomingHttpHeaders): boolean {
  return [bearerKey(headers), cookieKey(headers)].some((key) => key !== null && validateApiKey(key));
}
