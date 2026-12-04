import { Router } from "express";
import { z } from "zod";
import { asyncHandler } from "../../middleware/errors";
import { requireHuman, requireWorkspaceRole, type Human } from "../../middleware/humanAuth";
import { decideApproval, listApprovals } from "./service";

export const approvalsRouter = Router();
approvalsRouter.use(requireHuman);

approvalsRouter.get("/", asyncHandler(async (_req, res) => {
  res.json(await listApprovals((res.locals.human as Human).organizationId));
}));

approvalsRouter.post("/:id/decide", requireWorkspaceRole("approver"), asyncHandler(async (req, res) => {
  const { decision } = z.object({ decision: z.enum(["approved", "denied"]) }).strict().parse(req.body);
  res.json(await decideApproval(req.params.id, res.locals.human as Human, decision));
}));
