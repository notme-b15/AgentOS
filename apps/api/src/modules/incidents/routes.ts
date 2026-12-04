import { Router } from "express";
import { asyncHandler } from "../../middleware/errors";
import { requireHuman } from "../../middleware/humanAuth";
import { analyzeIncident, getIncident, listIncidents } from "./service";

export const incidentsRouter = Router();
incidentsRouter.use(requireHuman);

incidentsRouter.get("/", asyncHandler(async (_req, res) => {
  res.json(await listIncidents((res.locals.human as { organizationId: string }).organizationId));
}));

incidentsRouter.post("/:id/analyze", asyncHandler(async (req, res) => {
  res.json(await analyzeIncident(req.params.id, (res.locals.human as { organizationId: string }).organizationId));
}));

incidentsRouter.get("/:id", asyncHandler(async (req, res) => {
  res.json(await getIncident(req.params.id, (res.locals.human as { organizationId: string }).organizationId));
}));
