import type { RequestHandler } from "express";
import { supabase } from "../supabase";
import { asyncHandler, HttpError } from "./errors";

export interface Human {
  id: string;
  email: string;
  organizationId: string;
  role: "operator" | "approver" | "admin";
}

export function bearerToken(header: string | undefined): string {
  return header?.startsWith("Bearer ") ? header.slice(7).trim() : "";
}

/** Dashboard / owner calls: must carry a valid Supabase Auth session JWT. */
export const requireHuman: RequestHandler = asyncHandler(async (req, res, next) => {
  const token = bearerToken(req.headers.authorization);
  if (!token) throw new HttpError(401, "missing_bearer_token");

  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data.user?.email) throw new HttpError(401, "invalid_human_session");

  let memberships = await supabase.from("organization_memberships")
    .select("organization_id, role, created_at").eq("user_id", data.user.id)
    .order("created_at", { ascending: true });
  if (memberships.error) throw new HttpError(500, "workspace_lookup_failed", memberships.error.message);

  if (!memberships.data?.length) {
    const { error: createError } = await supabase.rpc("ensure_default_organization", {
      p_user_id: data.user.id, p_email: data.user.email,
    });
    if (createError) throw new HttpError(500, "workspace_setup_failed", createError.message);
    memberships = await supabase.from("organization_memberships")
      .select("organization_id, role, created_at").eq("user_id", data.user.id)
      .order("created_at", { ascending: true });
    if (memberships.error || !memberships.data?.length) {
      throw new HttpError(500, "workspace_setup_failed", memberships.error?.message);
    }
  }

  const requested = req.header("x-agentos-organization-id");
  const membership = requested
    ? memberships.data.find((item) => item.organization_id === requested)
    : memberships.data[0];
  if (!membership) throw new HttpError(403, "workspace_access_denied");

  res.locals.human = {
    id: data.user.id, email: data.user.email,
    organizationId: membership.organization_id,
    role: membership.role,
  } satisfies Human;
  next();
});

export function requireWorkspaceRole(...roles: Array<Human["role"]>): RequestHandler {
  return (req, res, next) => {
    const human = res.locals.human as Human | undefined;
    if (!human || (human.role !== "admin" && !roles.includes(human.role))) {
      next(new HttpError(403, "workspace_role_required"));
      return;
    }
    next();
  };
}
