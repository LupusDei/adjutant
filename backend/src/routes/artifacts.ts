/**
 * REST routes for Artifact management (adj-j7az6.1.4). Authenticated (mounted BEHIND
 * apiKeyAuth in index.ts) — the Commander/dashboard surface.
 *
 * POST   /api/artifacts               - Create an artifact ({ title, html, description?, slug?, createdBy? })
 * GET    /api/artifacts               - List artifacts (newest-first)
 * GET    /api/artifacts/:id           - Get a single artifact
 * PATCH  /api/artifacts/:id           - Update an artifact
 * DELETE /api/artifacts/:id           - Delete an artifact
 * POST   /api/artifacts/:id/publish   - Publish; returns { artifact, publicUrl }
 * POST   /api/artifacts/:id/unpublish - Unpublish (retains the token)
 * GET    /api/artifacts/:id/download  - Download the composed doc as an attachment (<slug>.html)
 *
 * A published artifact has its link for others in each answer, as publicUrl.
 *
 * Layered: route → store → compose. No business logic lives here.
 */

import { Router, type Request } from "express";

import { CreateArtifactSchema, UpdateArtifactSchema } from "../types/artifacts.js";
import type { Artifact } from "../types/artifacts.js";
import type { ArtifactStore } from "../services/artifact-store.js";
import { composeArtifactDocument } from "../services/artifact-html.js";
import { ownAddress, withPublicUrl, withPublicUrls } from "../services/public-address.js";
import { success, notFound, validationError } from "../utils/responses.js";

/**
 * Derive a filesystem-safe download filename base from an artifact. Prefers the explicit
 * slug, else slugifies the title; when neither yields any sluggable characters it falls
 * back to `artifact-<id>.html` — so the download always has a sensible, safe `<name>.html`
 * filename (no path traversal / header-injection chars). The `artifact-<id>` fallback is
 * kept identical to the iOS (`artifactDownloadFilename`) and web (`api.artifacts.download`)
 * clients so every layer names the same artifact the same way (adj-j7az6.5.3).
 */
export function artifactFilename(artifact: Artifact): string {
  for (const source of [artifact.slug, artifact.title]) {
    const slug = (source ?? "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 80)
      .replace(/-+$/g, "");
    if (slug) return `${slug}.html`;
  }
  return `artifact-${artifact.id}.html`;
}

function withLink(req: Request, artifact: Artifact) {
  return withPublicUrl(artifact, "a", ownAddress(req));
}

export function createArtifactsRouter(
  store: ArtifactStore,
  compose: (artifact: Artifact) => string = composeArtifactDocument,
): Router {
  const router = Router();

  // POST /api/artifacts
  router.post("/", (req, res) => {
    const parsed = CreateArtifactSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json(validationError("Invalid artifact", parsed.error.message));
      return;
    }

    const createdBy = (req.body as Record<string, unknown>)["createdBy"];
    const artifact = store.createArtifact({
      title: parsed.data.title,
      html: parsed.data.html,
      description: parsed.data.description,
      slug: parsed.data.slug,
      createdBy: typeof createdBy === "string" ? createdBy : undefined,
    });

    res.status(201).json(success(artifact));
  });

  // GET /api/artifacts
  router.get("/", async (req, res) => {
    res.json(success(await withPublicUrls(store.listArtifacts(), "a", ownAddress(req))));
  });

  // GET /api/artifacts/:id
  router.get("/:id", async (req, res) => {
    const artifact = store.getArtifact(req.params.id);
    if (!artifact) {
      res.status(404).json(notFound("Artifact", req.params.id));
      return;
    }
    res.json(success(await withLink(req, artifact)));
  });

  // PATCH /api/artifacts/:id
  router.patch("/:id", async (req, res) => {
    const parsed = UpdateArtifactSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json(validationError("Invalid artifact update", parsed.error.message));
      return;
    }

    const artifact = store.updateArtifact(req.params.id, {
      title: parsed.data.title,
      html: parsed.data.html,
      description: parsed.data.description,
      slug: parsed.data.slug,
    });
    if (!artifact) {
      res.status(404).json(notFound("Artifact", req.params.id));
      return;
    }
    res.json(success(await withLink(req, artifact)));
  });

  // DELETE /api/artifacts/:id
  router.delete("/:id", (req, res) => {
    const deleted = store.deleteArtifact(req.params.id);
    if (!deleted) {
      res.status(404).json(notFound("Artifact", req.params.id));
      return;
    }
    res.json(success({ id: req.params.id, deleted: true }));
  });

  // POST /api/artifacts/:id/publish
  router.post("/:id/publish", async (req, res) => {
    const published = store.publishArtifact(req.params.id);
    if (!published) {
      res.status(404).json(notFound("Artifact", req.params.id));
      return;
    }
    const artifact = await withLink(req, published);
    res.json(success({ artifact, publicUrl: artifact.publicUrl }));
  });

  // POST /api/artifacts/:id/unpublish — revokes public access; the token is retained so a
  // later re-publish revives the same link.
  router.post("/:id/unpublish", (req, res) => {
    const artifact = store.unpublishArtifact(req.params.id);
    if (!artifact) {
      res.status(404).json(notFound("Artifact", req.params.id));
      return;
    }
    res.json(success({ artifact }));
  });

  // GET /api/artifacts/:id/download — authed owner download of the composed, sanitized,
  // self-contained document as a file attachment.
  router.get("/:id/download", (req, res) => {
    const artifact = store.getArtifact(req.params.id);
    if (!artifact) {
      res.status(404).json(notFound("Artifact", req.params.id));
      return;
    }
    const document = compose(artifact);
    res
      .status(200)
      .set("Content-Type", "text/html; charset=utf-8")
      .set("Content-Disposition", `attachment; filename="${artifactFilename(artifact)}"`)
      .set("X-Content-Type-Options", "nosniff")
      .send(document);
  });

  return router;
}
