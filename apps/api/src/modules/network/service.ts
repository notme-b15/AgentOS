import { randomUUID } from "node:crypto";
import type { DelegationClaims, PassportClaims, ProductCategory } from "@agentos/shared";
import { supabase } from "../../supabase";
import { HttpError } from "../../middleware/errors";
import { audit } from "../audit/service";
import { issuePassport } from "../credentials/service";
import { delegateTaskSchema, specialistProfileSchema } from "../agents/schema";

export async function listPrivateSpecialists(organizationId: string) {
  const { data: profiles, error } = await supabase.from("specialist_registry")
    .select("agent_id, owner, display_name, category, description, verified_at, created_at")
    .eq("organization_id", organizationId).order("created_at", { ascending: false });
  if (error) throw new HttpError(500, "db_error", error.message);
  if (!profiles?.length) return [];
  const ids = profiles.map((p) => p.agent_id);
  const [agents, policies] = await Promise.all([
    supabase.from("agents").select("id, name, status").eq("organization_id", organizationId).in("id", ids),
    supabase.from("policies").select("agent_id, scopes").eq("organization_id", organizationId).in("agent_id", ids),
  ]);
  if (agents.error || policies.error) throw new HttpError(500, "db_error", agents.error?.message ?? policies.error?.message);
  const active = new Map((agents.data ?? []).filter((a) => a.status === "active").map((a) => [a.id, a]));
  const canPurchase = new Set((policies.data ?? []).filter((p) => p.scopes.includes("purchase")).map((p) => p.agent_id));
  return profiles.filter((p) => active.has(p.agent_id) && canPurchase.has(p.agent_id))
    .map((p) => ({ ...p, agent_name: active.get(p.agent_id)?.name }));
}

export async function registerPrivateSpecialist(actor: string, organizationId: string, input: unknown) {
  const profile = specialistProfileSchema.parse(input);
  const { data: agent, error: agentError } = await supabase.from("agents")
    .select("id, name, owner, status").eq("id", profile.agent_id).eq("organization_id", organizationId).maybeSingle();
  if (agentError) throw new HttpError(500, "db_error", agentError.message);
  if (!agent) throw new HttpError(404, "agent_not_found");
  if (agent.status !== "active") throw new HttpError(409, "agent_revoked");
  const { data: policy, error: policyError } = await supabase.from("policies")
    .select("scopes").eq("agent_id", profile.agent_id).eq("organization_id", organizationId).maybeSingle();
  if (policyError) throw new HttpError(500, "db_error", policyError.message);
  if (!policy?.scopes.includes("purchase")) throw new HttpError(409, "purchase_scope_required");

  const { data: previous, error: previousError } = await supabase.from("specialist_registry")
    .select("category").eq("agent_id", profile.agent_id).eq("organization_id", organizationId).maybeSingle();
  if (previousError) throw new HttpError(500, "db_error", previousError.message);

  const { data, error } = await supabase.from("specialist_registry").upsert({
    ...profile, owner: actor, organization_id: organizationId, verified_at: new Date().toISOString(),
  }).select().single();
  if (error) throw new HttpError(500, "db_error", error.message);
  if (previous && previous.category !== profile.category) {
    const { data: active, error: activeError } = await supabase.from("delegations")
      .select("id, parent_agent_id").eq("specialist_agent_id", profile.agent_id).eq("organization_id", organizationId).eq("status", "active");
    if (activeError) throw new HttpError(500, "db_error", activeError.message);
    for (const delegation of active ?? []) {
      const { error: revokeError } = await supabase.from("delegations").update({ status: "revoked" }).eq("id", delegation.id).eq("organization_id", organizationId);
      if (revokeError) throw new HttpError(500, "db_error", revokeError.message);
      const { error: approvalsError } = await supabase.from("approvals")
        .update({ status: "denied", note: "Specialist category changed", decided_at: new Date().toISOString() })
        .eq("organization_id", organizationId).eq("status", "pending").contains("params", { delegation: { id: delegation.id } });
      if (approvalsError) throw new HttpError(500, "db_error", approvalsError.message);
      await audit({ agentId: delegation.parent_agent_id, action: "delegation_revoked", decision: "allowed", reason: "ok",
        payload: { delegation_id: delegation.id, specialist_agent_id: profile.agent_id, by: actor, cause: "specialist_category_changed" } });
    }
  }
  await audit({ agentId: agent.id, action: "specialist_registered", decision: "allowed", reason: "ok",
    payload: { by: actor, category: profile.category, display_name: profile.display_name } });
  return data;
}

export async function removePrivateSpecialist(actor: string, organizationId: string, agentId: string) {
  const { data: profile, error: readError } = await supabase.from("specialist_registry")
    .select("agent_id, owner").eq("agent_id", agentId).eq("organization_id", organizationId).maybeSingle();
  if (readError) throw new HttpError(500, "db_error", readError.message);
  if (!profile) throw new HttpError(404, "specialist_not_found");
  const { error } = await supabase.from("specialist_registry").delete().eq("agent_id", agentId).eq("organization_id", organizationId);
  if (error) throw new HttpError(500, "db_error", error.message);
  const { data: active, error: activeError } = await supabase.from("delegations")
    .select("id").eq("specialist_agent_id", agentId).eq("organization_id", organizationId).eq("status", "active");
  if (activeError) throw new HttpError(500, "db_error", activeError.message);
  for (const d of active ?? []) {
    const { error: revokeError } = await supabase.from("delegations").update({ status: "revoked" }).eq("id", d.id).eq("organization_id", organizationId);
    if (revokeError) throw new HttpError(500, "db_error", revokeError.message);
    const { error: approvalsError } = await supabase.from("approvals")
      .update({ status: "denied", note: "Specialist removed from private network", decided_at: new Date().toISOString() })
      .eq("organization_id", organizationId).eq("status", "pending").contains("params", { delegation: { id: d.id } });
    if (approvalsError) throw new HttpError(500, "db_error", approvalsError.message);
  }
  await audit({ agentId, action: "specialist_removed", decision: "allowed", reason: "ok", payload: { by: actor } });
  return { ok: true };
}

export async function listDelegations(organizationId: string) {
  const { data, error } = await supabase.from("delegations").select("*").eq("organization_id", organizationId)
    .order("created_at", { ascending: false }).limit(200);
  if (error) throw new HttpError(500, "db_error", error.message);
  if (!data?.length) return [];
  const ids = [...new Set(data.flatMap((d) => [d.parent_agent_id, d.specialist_agent_id]))];
  const { data: agents, error: agentError } = await supabase.from("agents").select("id, name").eq("organization_id", organizationId).in("id", ids);
  if (agentError) throw new HttpError(500, "db_error", agentError.message);
  const names = new Map((agents ?? []).map((a) => [a.id, a.name]));
  return data.map((d) => ({ ...d, parent_name: names.get(d.parent_agent_id), specialist_name: names.get(d.specialist_agent_id) }));
}

export async function revokeDelegation(owner: string, organizationId: string, id: string) {
  const { data, error } = await supabase.from("delegations").update({ status: "revoked" })
    .eq("id", id).eq("organization_id", organizationId).eq("status", "active").select().maybeSingle();
  if (error) throw new HttpError(500, "db_error", error.message);
  if (!data) throw new HttpError(404, "delegation_not_found");
  const { error: approvalsError } = await supabase.from("approvals")
    .update({ status: "denied", note: "Delegation revoked", decided_at: new Date().toISOString() })
    .eq("organization_id", organizationId).eq("status", "pending").contains("params", { delegation: { id } });
  if (approvalsError) throw new HttpError(500, "db_error", approvalsError.message);
  await audit({ agentId: data.parent_agent_id, action: "delegation_revoked", decision: "allowed", reason: "ok",
    payload: { delegation_id: id, specialist_agent_id: data.specialist_agent_id, by: owner } });
  return data;
}

export async function discoverSpecialists(organizationId: string, category?: ProductCategory) {
  const specialists = await listPrivateSpecialists(organizationId);
  return { count: specialists.filter((s) => !category || s.category === category).length,
    specialists: specialists.filter((s) => !category || s.category === category) };
}

export async function delegateTask(parent: PassportClaims, input: unknown) {
  if (parent.delegation) throw new HttpError(403, "nested_delegation_not_allowed");
  const request = delegateTaskSchema.parse(input);
  if (request.specialist_agent_id === parent.sub) throw new HttpError(400, "invalid_delegation_target");
  if (!parent.scopes.includes("purchase")) {
    throw new HttpError(403, "delegation_scope_exceeds_parent");
  }
  if (request.scopes.some((scope) => !parent.scopes.includes(scope))) {
    throw new HttpError(403, "delegation_scope_exceeds_parent");
  }
  if (request.budget > parent.daily_budget) throw new HttpError(400, "delegation_budget_exceeds_parent");
  if (parent.mission && (request.budget > parent.mission.budget
    || request.max_quantity > parent.mission.max_quantity)) {
    throw new HttpError(400, "delegation_exceeds_parent_mission");
  }

  const { data: profile, error: profileError } = await supabase.from("specialist_registry")
    .select("agent_id, owner, display_name, category, description, verified_at")
    .eq("agent_id", request.specialist_agent_id).eq("organization_id", parent.organization_id ?? "").maybeSingle();
  if (profileError) throw new HttpError(500, "db_error", profileError.message);
  if (!profile || !profile.verified_at) throw new HttpError(404, "specialist_not_found");
  if (parent.mission && profile.category !== parent.mission.category) {
    throw new HttpError(403, "delegation_category_exceeds_parent");
  }
  const [specialistResult, specialistPolicyResult] = await Promise.all([
    supabase.from("agents").select("id, status").eq("id", profile.agent_id).eq("organization_id", parent.organization_id ?? "").maybeSingle(),
    supabase.from("policies").select("scopes, max_per_txn, daily_budget, approval_threshold")
      .eq("agent_id", profile.agent_id).eq("organization_id", parent.organization_id ?? "").maybeSingle(),
  ]);
  const specialist = specialistResult.data;
  const specialistError = specialistResult.error;
  const specialistPolicy = specialistPolicyResult.data;
  if (specialistError || specialistPolicyResult.error) {
    throw new HttpError(500, "db_error", specialistError?.message ?? specialistPolicyResult.error?.message);
  }
  if (!specialist || specialist.status !== "active") throw new HttpError(409, "specialist_unavailable");
  if (!specialistPolicy?.scopes.includes("purchase")) throw new HttpError(409, "specialist_unavailable");
  if (request.scopes.some((scope) => !specialistPolicy.scopes.includes(scope))) {
    throw new HttpError(403, "delegation_scope_not_supported");
  }
  if (request.budget > specialistPolicy.daily_budget) {
    throw new HttpError(400, "delegation_budget_exceeds_specialist");
  }

  const now = Math.floor(Date.now() / 1000);
  const maxExpiry = Math.min(parent.exp ?? now, parent.mission?.expires_at ?? Number.MAX_SAFE_INTEGER);
  const expiresAt = Math.min(now + request.ttl_seconds, maxExpiry);
  if (expiresAt - now < 60) throw new HttpError(400, "delegation_expiry_exceeds_parent");
  const category = profile.category as ProductCategory;
  const missionId = randomUUID();
  const delegationId = randomUUID();
  const maxPerTxn = Math.min(parent.max_per_txn, specialistPolicy.max_per_txn, request.budget);
  const delegation: DelegationClaims = {
    id: delegationId, specialist_agent_id: profile.agent_id, mission_id: missionId,
    ...(parent.mission ? { parent_mission: parent.mission } : {}),
  };
  const mission = {
    id: missionId, task: request.task, category, max_quantity: request.max_quantity,
    budget: request.budget, expires_at: expiresAt,
  };

  const { error: insertError } = await supabase.from("delegations").insert({
    id: delegationId, owner: parent.owner, organization_id: parent.organization_id,
    parent_agent_id: parent.sub,
    specialist_agent_id: profile.agent_id, mission_id: missionId,
    task: request.task, category, scopes: request.scopes, budget: request.budget,
    max_quantity: request.max_quantity,
    status: "active", expires_at: new Date(expiresAt * 1000).toISOString(),
  });
  if (insertError) throw new HttpError(500, "db_error", insertError.message);

  const { token, expires_at } = await issuePassport(
    { id: parent.sub, owner: parent.owner, organization_id: parent.organization_id, token_version: parent.ver },
    {
      scopes: request.scopes, max_per_txn: maxPerTxn,
      daily_budget: Math.min(parent.daily_budget, specialistPolicy.daily_budget),
      approval_threshold: Math.min(parent.approval_threshold, specialistPolicy.approval_threshold, maxPerTxn),
      mission, delegation,
    },
    expiresAt - now,
  );
  await audit({ agentId: parent.sub, action: "delegation_issued", decision: "allowed", reason: "ok",
    payload: { delegation_id: delegationId, specialist_agent_id: profile.agent_id,
      specialist: profile.display_name, mission_id: missionId, task: request.task,
      category, scopes: request.scopes, budget: request.budget, max_quantity: request.max_quantity,
      expires_at: new Date(expiresAt * 1000).toISOString() } });
  return { delegation, specialist: profile, mission, passport: token, expires_at };
}
