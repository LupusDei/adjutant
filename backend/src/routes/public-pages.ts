/**
 * What the public address leads to: the pages you have published, and nothing else.
 *
 * It is a server of its own, on a port of its own, so that no setting and no mistake elsewhere can
 * open the rest of Adjutant to everybody. There is no login that would stop them.
 */

import express, { type Express } from "express";

import type { ArtifactStore } from "../services/artifact-store.js";
import type { EventStore } from "../services/event-store.js";
import type { ProposalStore } from "../services/proposal-store.js";
import { error } from "../utils/responses.js";
import { createPublicArtifactsRouter } from "./public-artifacts.js";
import { createPublicProposalsRouter } from "./public-proposals.js";
import { createWebhooksRouter } from "./webhooks.js";

interface Stores {
  proposalStore: ProposalStore;
  artifactStore: ArtifactStore;
  eventStore: EventStore;
}

export function createPublicPagesApp({ proposalStore, artifactStore, eventStore }: Stores): Express {
  const app = express();
  app.disable("x-powered-by");

  // scripts/tunnel.sh asks this before it opens the tunnel.
  app.get("/health", (_req, res) => { res.json({ status: "ok", serves: "published pages" }); });
  app.use("/p", createPublicProposalsRouter(proposalStore));
  app.use("/a", createPublicArtifactsRouter(artifactStore));
  // Services elsewhere send these. They are signed, and the signature is checked.
  app.use("/api/webhooks", createWebhooksRouter(eventStore));
  // The iPhone app asks here if somebody enters the public address in it, and shows this message.
  app.use("/api", (_req, res) => {
    res.status(404).json(error(
      "PUBLISHED_PAGES_ONLY",
      "Only published pages are at this address. The one for your own devices is in the settings of the web app, under Remote Access.",
    ));
  });
  app.use((_req, res) => { res.status(404).type("text").send("There is no such page."); });

  return app;
}
