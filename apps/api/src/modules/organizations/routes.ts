import { Router } from "express";
import { z } from "zod";
import { supabase } from "../../supabase";
import { asyncHandler, HttpError } from "../../middleware/errors";
import { requireHuman, requireWorkspaceRole, type Human } from "../../middleware/humanAuth";
import { audit } from "../audit/service";

export const organizationsRouter = Router();
organizationsRouter.use(requireHuman);
const human = (res: { locals: Record<string, unknown> }) => res.locals.human as Human;
const organizationSchema = z.object({ name: z.string().trim().min(2).max(120) }).strict();
const memberSchema = z.object({ email: z.string().email().max(254), role: z.enum(["operator", "approver", "admin"]) }).strict();

organizationsRouter.get("/", asyncHandler(async (_req, res) => {
  const actor = human(res);
  const { data, error } = await supabase.from("organization_memberships")
    .select("organization_id, role, organizations(name)").eq("user_id", actor.id).order("created_at");
  if (error) throw new HttpError(500, "workspace_lookup_failed", error.message);
  res.json((data ?? []).map((membership) => ({
    id: membership.organization_id,
    name: (membership.organizations as any)?.name ?? "Workspace",
    role: membership.role,
    current: membership.organization_id === actor.organizationId,
  })));
}));

organizationsRouter.post("/", asyncHandler(async (req, res) => {
  const actor = human(res);
  const { name } = organizationSchema.parse(req.body);
  const { data: organization, error } = await supabase.from("organizations")
    .insert({ name, created_by: actor.id }).select("id, name").single();
  if (error) throw new HttpError(500, "workspace_create_failed", error.message);
  const { error: membershipError } = await supabase.from("organization_memberships")
    .insert({ organization_id: organization.id, user_id: actor.id, role: "admin" });
  if (membershipError) {
    await supabase.from("organizations").delete().eq("id", organization.id);
    throw new HttpError(500, "workspace_create_failed", membershipError.message);
  }
  await audit({ agentId: null, organizationId: organization.id, action: "workspace_created", decision: "allowed",
    reason: "ok", payload: { by: actor.email, name } });
  res.status(201).json({ ...organization, role: "admin" });
}));

organizationsRouter.get("/members", asyncHandler(async (_req, res) => {
  const { data, error } = await supabase.from("organization_memberships")
    .select("user_id, role, created_at").eq("organization_id", human(res).organizationId)
    .order("created_at", { ascending: true });
  if (error) throw new HttpError(500, "workspace_members_failed", error.message);
  res.json(data ?? []);
}));

organizationsRouter.post("/members", requireWorkspaceRole("admin"), asyncHandler(async (req, res) => {
  const actor = human(res);
  const input = memberSchema.parse(req.body);
  let page = 1;
  let user = null;
  while (!user) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw new HttpError(500, "auth_user_lookup_failed", error.message);
    user = data.users.find((candidate) => candidate.email?.toLowerCase() === input.email.toLowerCase()) ?? null;
    if (user || data.users.length < 1000) break;
    page++;
  }
  if (!user) throw new HttpError(404, "auth_user_not_found", "Create the user's Supabase Auth account before adding them to this workspace.");
  const { data, error } = await supabase.from("organization_memberships")
    .upsert({ organization_id: actor.organizationId, user_id: user.id, role: input.role })
    .select("organization_id, user_id, role, created_at").single();
  if (error) throw new HttpError(500, "workspace_member_save_failed", error.message);
  await audit({ agentId: null, organizationId: actor.organizationId, action: "workspace_member_added", decision: "allowed",
    reason: "ok", payload: { by: actor.email, user_id: user.id, email: user.email, role: input.role } });
  res.status(201).json({ ...data, email: user.email });
}));

organizationsRouter.patch("/members/:userId", requireWorkspaceRole("admin"), asyncHandler(async (req, res) => {
  const actor = human(res);
  const { role } = z.object({ role: z.enum(["operator", "approver", "admin"]) }).strict().parse(req.body);
  if (req.params.userId === actor.id && role !== "admin") {
    throw new HttpError(409, "cannot_demote_current_admin");
  }
  const target = await supabase.from("organization_memberships").select("role")
    .eq("organization_id", actor.organizationId).eq("user_id", req.params.userId).maybeSingle();
  if (target.error) throw new HttpError(500, "workspace_member_lookup_failed", target.error.message);
  if (!target.data) throw new HttpError(404, "workspace_member_not_found");
  if (target.data.role === "admin" && role !== "admin") await assertAnotherAdmin(actor.organizationId, req.params.userId);
  const { data, error } = await supabase.from("organization_memberships").update({ role })
    .eq("organization_id", actor.organizationId).eq("user_id", req.params.userId)
    .select("organization_id, user_id, role, created_at").single();
  if (error) throw new HttpError(500, "workspace_member_save_failed", error.message);
  await audit({ agentId: null, organizationId: actor.organizationId, action: "workspace_member_role_changed", decision: "allowed",
    reason: "ok", payload: { by: actor.email, user_id: req.params.userId, role } });
  res.json(data);
}));

organizationsRouter.delete("/members/:userId", requireWorkspaceRole("admin"), asyncHandler(async (req, res) => {
  const actor = human(res);
  if (req.params.userId === actor.id) throw new HttpError(409, "cannot_remove_self");
  const target = await supabase.from("organization_memberships").select("role")
    .eq("organization_id", actor.organizationId).eq("user_id", req.params.userId).maybeSingle();
  if (target.error) throw new HttpError(500, "workspace_member_lookup_failed", target.error.message);
  if (!target.data) throw new HttpError(404, "workspace_member_not_found");
  if (target.data.role === "admin") await assertAnotherAdmin(actor.organizationId, req.params.userId);
  const { error } = await supabase.from("organization_memberships").delete()
    .eq("organization_id", actor.organizationId).eq("user_id", req.params.userId);
  if (error) throw new HttpError(500, "workspace_member_remove_failed", error.message);
  await audit({ agentId: null, organizationId: actor.organizationId, action: "workspace_member_removed", decision: "allowed",
    reason: "ok", payload: { by: actor.email, user_id: req.params.userId } });
  res.json({ ok: true });
}));

async function assertAnotherAdmin(organizationId: string, excludeUserId: string) {
  const { count, error } = await supabase.from("organization_memberships").select("user_id", { count: "exact", head: true })
    .eq("organization_id", organizationId).eq("role", "admin").neq("user_id", excludeUserId);
  if (error) throw new HttpError(500, "workspace_member_lookup_failed", error.message);
  if (!count) throw new HttpError(409, "last_workspace_admin");
}
