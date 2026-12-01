import { Router } from "express";
import { asyncHandler } from "../../middleware/errors";
import { requireHuman, type Human } from "../../middleware/humanAuth";
import { chatWithAgent, diagnoseGemini, getAssistantStatus, listAssistantAgents } from "./service";

export const assistantRouter = Router();
assistantRouter.use(requireHuman);
const human = (res: { locals: Record<string, unknown> }) => res.locals.human as Human;

assistantRouter.get("/agents", asyncHandler(async (_req, res) => {
  res.json(await listAssistantAgents(human(res).email));
}));

assistantRouter.get("/status", (_req, res) => {
  res.json(getAssistantStatus());
});

assistantRouter.get("/diagnose", asyncHandler(async (_req, res) => {
  res.json(await diagnoseGemini());
}));

assistantRouter.post("/chat", asyncHandler(async (req, res) => {
  res.json(await chatWithAgent(human(res).email, req.body));
}));
