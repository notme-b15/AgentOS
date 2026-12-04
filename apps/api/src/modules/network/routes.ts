import { Router } from "express";
import { asyncHandler } from "../../middleware/errors";
import { requireHuman, requireWorkspaceRole, type Human } from "../../middleware/humanAuth";
import {
  listDelegations, listPrivateSpecialists, registerPrivateSpecialist, removePrivateSpecialist, revokeDelegation,
} from "./service";

export const networkRouter = Router();
networkRouter.use(requireHuman);
const human = (res: { locals: Record<string, unknown> }) => res.locals.human as Human;

networkRouter.get("/specialists", asyncHandler(async (_req, res) => {
  res.json(await listPrivateSpecialists(human(res).organizationId));
}));

networkRouter.post("/specialists", requireWorkspaceRole("operator"), asyncHandler(async (req, res) => {
  const actor = human(res);
  res.status(201).json(await registerPrivateSpecialist(actor.email, actor.organizationId, req.body));
}));

networkRouter.delete("/specialists/:agentId", requireWorkspaceRole("operator"), asyncHandler(async (req, res) => {
  res.json(await removePrivateSpecialist(human(res).email, human(res).organizationId, req.params.agentId));
}));

networkRouter.get("/delegations", asyncHandler(async (_req, res) => {
  res.json(await listDelegations(human(res).organizationId));
}));

networkRouter.delete("/delegations/:id", requireWorkspaceRole("operator"), asyncHandler(async (req, res) => {
  res.json(await revokeDelegation(human(res).email, human(res).organizationId, req.params.id));
}));
