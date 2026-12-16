/**
 * Access keys, which your other devices need to reach Adjutant (services/access-gate.ts).
 *
 * GET    /api/keys      - What the keys are for, and when they were made. Never the keys.
 * POST   /api/keys      - Make a key. The answer is the only place where it is ever shown.
 * DELETE /api/keys/:id  - Revoke a key. It stops working at once.
 *
 * Only this computer may use these, so that a key can't be used to make more of them
 * (middleware/own-pages.ts refuses everybody else before they get here).
 */

import { Router } from "express";
import { z } from "zod";

import { isFromAnotherDevice } from "../services/access.js";
import { createApiKey, listApiKeys, revokeApiKey } from "../services/api-key-service.js";
import { forbidden, notFound, success, validationError } from "../utils/responses.js";

export const keysRouter = Router();

const NewKeySchema = z.object({
  label: z.string().trim().max(80).optional(),
});

/** What the list says about a key. The id is the start of its hash, never of the key. */
function describe(key: { hashPrefix: string; label: string | undefined; createdAt: string }) {
  return { id: key.hashPrefix, label: key.label ?? null, createdAt: key.createdAt };
}

// Once more here, in case the order of the middleware ever changes.
keysRouter.use((req, res, next) => {
  if (isFromAnotherDevice(req.headers)) {
    res.status(403).json(forbidden("Access keys can only be made and revoked on the computer where Adjutant runs"));
    return;
  }
  next();
});

keysRouter.get("/", (_req, res) => {
  res.json(success(listApiKeys().map(describe)));
});

keysRouter.post("/", (req, res) => {
  const parsed = NewKeySchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json(validationError("The name of a key can have up to 80 characters"));
    return;
  }
  const { key, ...made } = createApiKey(parsed.data.label || undefined);
  res.status(201).json(success({ key, ...describe(made) }));
});

keysRouter.delete("/:id", (req, res) => {
  if (!revokeApiKey(req.params.id)) {
    res.status(404).json(notFound("Access key", req.params.id));
    return;
  }
  res.json(success({ revoked: req.params.id }));
});
