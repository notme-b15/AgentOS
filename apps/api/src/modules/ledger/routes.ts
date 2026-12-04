import { Router } from "express";
import { asyncHandler, HttpError } from "../../middleware/errors";
import { requireHuman } from "../../middleware/humanAuth";
import { supabase } from "../../supabase";

export const transactionsRouter = Router();
transactionsRouter.use(requireHuman);

transactionsRouter.get("/", asyncHandler(async (req, res) => {
  let q = supabase.from("transactions").select("*").order("created_at", { ascending: false }).limit(100);
  q = q.eq("organization_id", (res.locals.human as { organizationId: string }).organizationId);
  if (typeof req.query.agent_id === "string") q = q.eq("agent_id", req.query.agent_id);
  const { data, error } = await q;
  if (error) throw new HttpError(500, "db_error", error.message);
  res.json(data);
}));
