import { Router } from "express";
import { asyncHandler } from "../middleware/errors";
import { bearerToken } from "../middleware/humanAuth";
import { runPipeline } from "./pipeline";

export const gatewayRouter = Router();

// The ONLY door for agent actions. Body: { action, params }. Header: Bearer <passport>.
gatewayRouter.post("/execute", asyncHandler(async (req, res) => {
  const out = await runPipeline(bearerToken(req.headers.authorization), req.body);
  res.status(out.status).json(out.body);
}));
