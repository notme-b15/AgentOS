import { Router } from "express";
import { asyncHandler } from "../../middleware/errors";
import { requireHuman, type Human } from "../../middleware/humanAuth";
import {
  listDelegations, listPrivateSpecialists, registerPrivateSpecialist, removePrivateSpecialist, revokeDelegation,
} from "./service";

export const networkRouter = Router();
networkRouter.use(requireHuman);
const human = (res: { locals: Record<string, unknown> }) => res.locals.human as Human;

networkRouter.get("/specialists", asyncHandler(async (_req, res) => {
  res.json(await listPrivateSpecialists(human(res).email));
}));

networkRouter.post("/specialists", asyncHandler(async (req, res) => {
  res.status(201).json(await registerPrivateSpecialist(human(res).email, req.body));
}));

networkRouter.delete("/specialists/:agentId", asyncHandler(async (req, res) => {
  res.json(await removePrivateSpecialist(human(res).email, req.params.agentId));
}));

networkRouter.get("/delegations", asyncHandler(async (_req, res) => {
  res.json(await listDelegations(human(res).email));
}));

networkRouter.delete("/delegations/:id", asyncHandler(async (req, res) => {
  res.json(await revokeDelegation(human(res).email, req.params.id));
}));
