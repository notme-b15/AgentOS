import { Router } from "express";
import { asyncHandler } from "../../middleware/errors";
import { requireHuman, requireWorkspaceRole, type Human } from "../../middleware/humanAuth";
import {
  getAgent, issueMission, listAgents, registerAgent, revokeAgent, rotatePassport, updatePolicy,
} from "./service";

export const agentsRouter = Router();
agentsRouter.use(requireHuman); // every route here needs a logged-in human

const human = (res: { locals: Record<string, unknown> }) => res.locals.human as Human;

// Owner always comes from the verified session, never from the request body
agentsRouter.post("/", requireWorkspaceRole("operator"), asyncHandler(async (req, res) => {
  const actor = human(res);
  const out = await registerAgent(actor.email, actor.organizationId, req.body);
  res.status(201).json({
    ...out,
    note: "The passport is shown once and is not stored. Keep it secret.",
  });
}));

agentsRouter.get("/", asyncHandler(async (_req, res) => {
  res.json(await listAgents(human(res).organizationId));
}));

agentsRouter.get("/:id", asyncHandler(async (req, res) => {
  res.json(await getAgent(req.params.id, human(res).organizationId));
}));

agentsRouter.put("/:id/policy", requireWorkspaceRole("operator"), asyncHandler(async (req, res) => {
  res.json(await updatePolicy(req.params.id, human(res).organizationId, human(res).email, req.body));
}));

agentsRouter.post("/:id/passport", requireWorkspaceRole("operator"), asyncHandler(async (req, res) => {
  res.json(await rotatePassport(req.params.id, human(res).organizationId, human(res).email, req.body));
}));

agentsRouter.post("/:id/missions", requireWorkspaceRole("operator"), asyncHandler(async (req, res) => {
  const out = await issueMission(req.params.id, human(res).organizationId, human(res).email, req.body);
  res.status(201).json({
    ...out,
    note: "This mission passport is shown once. Its limits and expiry are signed into the token.",
  });
}));

agentsRouter.post("/:id/revoke", requireWorkspaceRole("operator"), asyncHandler(async (req, res) => {
  res.json(await revokeAgent(req.params.id, human(res).organizationId, human(res).email));
}));
