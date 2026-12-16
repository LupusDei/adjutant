/**
 * Keeps the web app's server to this computer.
 *
 * Whoever reaches the web app can have agents run commands here. Your other devices come in
 * through Tailscale and the gate, which asks for an access key (backend/src/services/access-gate.ts)
 * and connects from this computer, too.
 *
 * The server has to listen on every address, because Safari doesn't try 127.0.0.1 when nothing
 * answers on ::1 (see vite.config.ts). So it is the connections that are checked: both ends have to
 * be a loopback address, which no other computer can connect to or from. That is decided before a
 * single byte is read, so it holds for pages, the API, WebSockets and Vite's own live updates alike.
 */

import { isIPv4, type Socket } from "node:net";

/** 127.0.0.0/8 and ::1, also in the IPv6 form that a server listening on both uses for IPv4. */
export function isLoopback(address: string | undefined): boolean {
  if (!address) return false;
  const v4 = address.replace(/^::ffff:/i, "");
  return address === "::1" || (isIPv4(v4) && v4.startsWith("127."));
}

/** Closes every connection that doesn't come from this computer over the loopback interface. */
export function onlyThisComputer(server: { on(event: "connection", listener: (socket: Socket) => void): unknown }): void {
  server.on("connection", (socket) => {
    if (!isLoopback(socket.remoteAddress) || !isLoopback(socket.localAddress)) socket.destroy();
  });
}
