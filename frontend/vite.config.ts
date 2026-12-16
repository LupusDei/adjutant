/// <reference types="vitest" />
import { Agent } from "node:http";
import type { Socket } from "node:net";

import { defineConfig, type PreviewServer, type ProxyOptions, type ViteDevServer } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// Port configuration with environment variable overrides
const FRONTEND_PORT = parseInt(process.env["VITE_PORT"] ?? "4200", 10);
const API_PORT = process.env["VITE_API_PORT"] ?? "4201";

// Proxy to the backend over IPv4 explicitly, never the literal "localhost"
// (adj-plck0). Node 24 resolves "localhost" with Happy Eyeballs and may pick
// ::1, which lands on the intermittently-hanging IPv6 loopback path and stalls
// the proxied request (and the /ws upgrade) until the client's 30s timeout.
const API_TARGET = `http://127.0.0.1:${API_PORT}`;

// Reuse proxy connections to the backend (adj-xbu7s root cause).
//
// http-proxy's default agent opens a BRAND-NEW TCP connection for every proxied
// request and the backend closes it after the response, leaving a TIME_WAIT
// entry that lingers for 2*MSL (30s on macOS). Under dashboard polling load
// that reached ~10,000 TIME_WAIT sockets on the backend port and ~35,000
// machine-wide — enough to exhaust the loopback ephemeral-port space, at which
// point NEW connections to ANY local port (Vite, the backend, static files,
// ngrok's upstream) randomly blackholed. That was the all-day "intermittent
// 30s timeout / frontend won't load" — a machine-level connection flood, not
// any single route.
//
// A keep-alive agent holds a small pool of persistent connections instead:
// thousands of proxied requests reuse ~a dozen sockets and the churn stops.
const keepAliveAgent = new Agent({ keepAlive: true, maxSockets: 64, keepAliveMsecs: 30_000 });

// Suppress noisy ECONNREFUSED proxy errors during startup (adj-084 Bug 1).
// The frontend starts before the backend is ready; these errors are transient
// and the browser retries automatically.
const suppressProxyError = (
  _err: Error,
  _req: unknown,
  res: { writeHead?: (status: number, headers: Record<string, string>) => void; end?: (body: string) => void },
) => {
  if (res.writeHead && res.end) {
    res.writeHead(502, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "Backend not ready yet" }));
  }
};

// Requests are passed on as they are, without Vite's `changeOrigin`. From the address they were
// sent to and the page they come from, the backend sees whether it may answer
// (backend/src/middleware/own-pages.ts).
const toBackend: ProxyOptions = {
  target: API_TARGET,
  configure: (proxy) => { proxy.on("error", suppressProxyError); },
};
const requests: ProxyOptions = { ...toBackend, agent: keepAliveAgent };

// The address to listen on, for both servers. Without one, only this computer can connect.
const BIND_HOST = process.env["ADJUTANT_BIND_HOST"];

// There is no login, so whoever reaches the web app can have agents run commands on this computer.
// Your other devices come in through Tailscale, which runs here as well. A connection from a
// computer to itself has the same address at both ends.
const refuseOtherComputers = ({ httpServer }: ViteDevServer | PreviewServer): void => {
  if (BIND_HOST) return;
  httpServer?.on("connection", (socket: Socket) => {
    if (socket.remoteAddress !== socket.localAddress) socket.destroy();
  });
};

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    {
      name: "refuse-other-computers",
      configureServer: refuseOtherComputers,
      configurePreviewServer: refuseOtherComputers,
    },
  ],
  // Not in node_modules, where it is by default: worktrees share that folder with the main
  // checkout, so starting the web app in one would replace the cache of the one that is running.
  cacheDir: ".vite",
  server: {
    port: FRONTEND_PORT,
    // Die instead of silently squatting another service's port (adj-z9dqs).
    //
    // Without this, Vite's default is to walk UP from 4200 when the port is
    // taken — and 4201 is the BACKEND. On 2026-09-02 a second dev stack did
    // exactly that, bound :4201 on IPv6, and every client that resolves
    // `localhost` to ::1 got index.html where the API should have been. The
    // whole fleet reported ENDPOINT_NOT_FOUND while 127.0.0.1:4201/health
    // stayed green. A hard failure here is loud and harmless; the fallback is
    // silent and fleet-wide.
    //
    // The launchd wrapper already passes --strictPort; setting it in the config
    // covers EVERY launch path (npm run dev, scripts/dev.sh, an agent's
    // bare `vite`), which is where the incident came from.
    strictPort: true,
    // Listen dual-stack so `localhost:4200` works in every browser (adj-e4rkt).
    //
    // Do NOT narrow this to one family. Safari does not fall back to 127.0.0.1
    // when nothing answers on ::1 — an IPv4-only listener makes localhost:4200
    // fail outright there, and it fails BEFORE reaching the server, so no
    // server-side redirect can rescue it.
    //
    // IPv6 loopback here is healthy. Measured warm on this port, dual-stack:
    // [::1] page 0/25 slow, [::1] /api 0/20 slow, HMR ws over [::1] 101. Every
    // earlier reading that condemned IPv6 was taken against a server that had
    // just restarted and was still dependency-optimizing (a cold request
    // measured 90s, then 3ms warm) — a cold-start artifact, not IPv6.
    //
    // The proxy targets below stay explicit 127.0.0.1 literals so the hop to
    // the backend never depends on name resolution.
    host: BIND_HOST ?? true,
    // Names that lead to your own devices. Vite adds localhost and IP addresses by itself. A
    // website could have any other name lead here, and then read what only you should see.
    allowedHosts: [".ts.net", ".local"],
    proxy: {
      "/api": requests,
      "/ws": { ...toBackend, ws: true },
      // Published proposals and artifacts, for links from before there was a public address. The
      // slash at the end matters: "/a" would also take "/api" and "/assets".
      "/p/": requests,
      "/a/": requests,
      // The page that the iPhone app shows when you talk to Adjutant.
      "/avatar": requests,
    },
  },
  // Same contract for `vite preview` (npm start / npm run start:frontend):
  // never wander onto a neighbouring port (adj-z9dqs).
  preview: {
    strictPort: true,
  },
  test: {
    globals: true,
    environment: "jsdom",
    setupFiles: ["./tests/setup.ts"],
  },
});
