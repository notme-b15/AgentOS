import { Router } from "express";
import { z } from "zod";
import { asyncHandler, HttpError } from "../../middleware/errors";
import { requireHuman, type Human } from "../../middleware/humanAuth";
import { authenticatePassport } from "./service";

export const passportsRouter = Router();
const requestSchema = z.object({ passport: z.string().min(1) }).strict();

// Diagnostic introspection is for the signed-in owner only. The passport is
// sent in the request body, never treated as the caller's authorization token.
passportsRouter.post("/verify", requireHuman, asyncHandler(async (req, res) => {
  const parsed = requestSchema.safeParse(req.body);
  if (!parsed.success) throw new HttpError(400, "invalid_request");
  const result = await authenticatePassport(parsed.data.passport);
  if (!result.ok) return res.status(401).json(result);
  const actor = res.locals.human as Human;
  if (result.claims.owner !== actor.email || result.claims.organization_id !== actor.organizationId) {
    throw new HttpError(403, "passport_not_owned_by_human");
  }
  res.json(result);
}));
