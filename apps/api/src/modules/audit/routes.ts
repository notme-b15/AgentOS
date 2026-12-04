import { Router } from "express";
import { asyncHandler, HttpError } from "../../middleware/errors";
import { requireHuman } from "../../middleware/humanAuth";
import { supabase } from "../../supabase";

export const auditRouter = Router();
auditRouter.use(requireHuman);

auditRouter.get("/", asyncHandler(async (req, res) => {
  const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 200);
  const human = res.locals.human as { organizationId: string };
  const { data, error } = await supabase
    .from("audit_log").select("*").eq("organization_id", human.organizationId).order("id", { ascending: false }).limit(limit);
  if (error) throw new HttpError(500, "db_error", error.message);
  res.json(data);
}));

// Recomputes the whole hash chain in SQL: { valid, broken_at }
auditRouter.get("/verify", asyncHandler(async (_req, res) => {
  const human = res.locals.human as { organizationId: string };
  const { data, error } = await supabase.rpc("verify_organization_audit_chain", { p_organization_id: human.organizationId });
  if (error) throw new HttpError(500, "db_error", error.message);
  res.json(data?.[0] ?? { valid: false, broken_at: null });
}));
