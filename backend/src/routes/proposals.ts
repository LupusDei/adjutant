/**
 * REST routes for proposal management.
 *
 * GET    /api/proposals                - List proposals (filter by status, type)
 * POST   /api/proposals                - Create a proposal
 * GET    /api/proposals/:id            - Get single proposal
 * PATCH  /api/proposals/:id            - Update proposal status (accept/dismiss/complete)
 * POST   /api/proposals/:id/comments   - Add a comment to a proposal
 * GET    /api/proposals/:id/comments   - Get comments for a proposal
 * POST   /api/proposals/:id/revisions  - Create a new revision of a proposal
 * GET    /api/proposals/:id/revisions  - Get revision history for a proposal
 * POST   /api/proposals/:id/publish    - Give it a public link
 * POST   /api/proposals/:id/unpublish  - Turn the link off
 *
 * A published proposal has its link for others in each answer, as publicUrl.
 */

import { Router, type Request } from "express";
import {
  CreateProposalSchema,
  UpdateProposalStatusSchema,
  ProposalFilterSchema,
  CreateCommentSchema,
  ReviseProposalSchema,
} from "../types/proposals.js";
import type { Proposal } from "../types/proposals.js";
import type { ProposalStore } from "../services/proposal-store.js";
import { ownAddress, withPublicUrl, withPublicUrls } from "../services/public-address.js";
import { success, badRequest, notFound, validationError } from "../utils/responses.js";

function withLink(req: Request, proposal: Proposal) {
  return withPublicUrl(proposal, "p", ownAddress(req));
}

export function createProposalsRouter(store: ProposalStore): Router {
  const router = Router();

  // GET /api/proposals
  router.get("/", async (req, res) => {
    const filterResult = ProposalFilterSchema.safeParse(req.query);
    if (!filterResult.success) {
      res.status(400).json(validationError("Invalid filter", filterResult.error.message));
      return;
    }

    const proposals = store.getProposals(filterResult.data);
    res.json(success(await withPublicUrls(proposals, "p", ownAddress(req))));
  });

  // POST /api/proposals
  router.post("/", (req, res) => {
    const bodyResult = CreateProposalSchema.safeParse(req.body);
    if (!bodyResult.success) {
      res.status(400).json(validationError("Invalid proposal", bodyResult.error.message));
      return;
    }

    const author = (req.body as Record<string, unknown>)["author"] as string | undefined;
    if (!author) {
      res.status(400).json(badRequest("Author is required"));
      return;
    }

    const proposal = store.insertProposal({
      author,
      title: bodyResult.data.title,
      description: bodyResult.data.description,
      type: bodyResult.data.type,
      project: bodyResult.data.project,
    });

    res.status(201).json(success(proposal));
  });

  // GET /api/proposals/:id
  router.get("/:id", async (req, res) => {
    const proposal = store.getProposal(req.params.id);
    if (!proposal) {
      res.status(404).json(notFound("Proposal", req.params.id));
      return;
    }
    res.json(success(await withLink(req, proposal)));
  });

  // PATCH /api/proposals/:id
  router.patch("/:id", async (req, res) => {
    const bodyResult = UpdateProposalStatusSchema.safeParse(req.body);
    if (!bodyResult.success) {
      res.status(400).json(validationError("Invalid status update", bodyResult.error.message));
      return;
    }

    const proposal = store.updateProposalStatus(req.params.id, bodyResult.data.status);
    if (!proposal) {
      res.status(404).json(notFound("Proposal", req.params.id));
      return;
    }

    res.json(success(await withLink(req, proposal)));
  });

  // POST /api/proposals/:id/comments
  router.post("/:id/comments", (req, res) => {
    const proposal = store.getProposal(req.params.id);
    if (!proposal) {
      res.status(404).json(notFound("Proposal", req.params.id));
      return;
    }

    const bodyResult = CreateCommentSchema.safeParse(req.body);
    if (!bodyResult.success) {
      res.status(400).json(validationError("Invalid comment", bodyResult.error.message));
      return;
    }

    const comment = store.insertComment({
      proposalId: req.params.id,
      author: bodyResult.data.author,
      body: bodyResult.data.body,
    });

    res.status(201).json(success(comment));
  });

  // GET /api/proposals/:id/comments
  router.get("/:id/comments", (req, res) => {
    const proposal = store.getProposal(req.params.id);
    if (!proposal) {
      res.status(404).json(notFound("Proposal", req.params.id));
      return;
    }

    const comments = store.getComments(req.params.id);
    res.json(success(comments));
  });

  // POST /api/proposals/:id/revisions
  router.post("/:id/revisions", async (req, res) => {
    const proposal = store.getProposal(req.params.id);
    if (!proposal) {
      res.status(404).json(notFound("Proposal", req.params.id));
      return;
    }

    const bodyResult = ReviseProposalSchema.safeParse(req.body);
    if (!bodyResult.success) {
      res.status(400).json(validationError("Invalid revision", bodyResult.error.message));
      return;
    }

    const revised = store.reviseProposal(req.params.id, {
      author: bodyResult.data.author,
      title: bodyResult.data.title,
      description: bodyResult.data.description,
      type: bodyResult.data.type,
      changelog: bodyResult.data.changelog,
    });

    if (!revised) {
      res.status(404).json(notFound("Proposal", req.params.id));
      return;
    }

    res.status(201).json(success(await withLink(req, revised)));
  });

  // GET /api/proposals/:id/revisions
  router.get("/:id/revisions", (req, res) => {
    const proposal = store.getProposal(req.params.id);
    if (!proposal) {
      res.status(404).json(notFound("Proposal", req.params.id));
      return;
    }

    const revisions = store.getRevisions(req.params.id);
    res.json(success(revisions));
  });

  // POST /api/proposals/:id/publish (adj-200)
  router.post("/:id/publish", async (req, res) => {
    const published = store.publishProposal(req.params.id);
    if (!published) {
      res.status(404).json(notFound("Proposal", req.params.id));
      return;
    }

    const proposal = await withLink(req, published);
    res.json(success({ proposal, publicUrl: proposal.publicUrl }));
  });

  // POST /api/proposals/:id/unpublish (adj-200)
  // Revokes public access: the share token is retained (so a later re-publish revives
  // the same link) but GET /p/:token will 404 until re-published.
  router.post("/:id/unpublish", (req, res) => {
    const proposal = store.unpublishProposal(req.params.id);
    if (!proposal) {
      res.status(404).json(notFound("Proposal", req.params.id));
      return;
    }

    res.json(success({ proposal }));
  });

  return router;
}
