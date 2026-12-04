import { randomBytes, randomUUID } from "node:crypto";
import { supabase } from "../../supabase";
import { HttpError } from "../../middleware/errors";
import { issuePassport } from "../credentials/service";
import { audit } from "../audit/service";
import { missionSchema, policyUpdateSchema, registerSchema, rotateSchema } from "./schema";

async function getAgentOrThrow(id: string, organizationId: string) {
  const { data, error } = await supabase.from("agents").select("*").eq("id", id)
    .eq("organization_id", organizationId).maybeSingle();
  if (error) throw new HttpError(500, "db_error", error.message);
  if (!data) throw new HttpError(404, "agent_not_found");
  return data;
}

async function getPolicyOrThrow(id: string, organizationId: string) {
  const { data, error } = await supabase.from("policies").select("*").eq("agent_id", id)
    .eq("organization_id", organizationId).maybeSingle();
  if (error) throw new HttpError(500, "db_error", error.message);
  if (!data) throw new HttpError(404, "policy_not_found");
  return data;
}

async function bumpVersion(id: string): Promise<number> {
  const { data, error } = await supabase.rpc("bump_token_version", { p_agent: id });
  if (error || typeof data !== "number") {
    throw new HttpError(500, "db_error", error?.message ?? "bump_token_version returned nothing");
  }
  return data;
}

/** Register an agent + policy and return its FIRST passport (shown once, never stored). */
export async function registerAgent(owner: string, organizationId: string, input: unknown): Promise<any>;
export async function registerAgent(owner: string, input: unknown): Promise<any>;
export async function registerAgent(owner: string, organizationOrInput: string | unknown, input?: unknown) {
  let organizationId: string;
  let request: unknown;
  if (typeof organizationOrInput === "string" && input !== undefined) {
    organizationId = organizationOrInput;
    request = input;
  } else {
    request = organizationOrInput;
    organizationId = await getLegacyOwnerOrganization(owner);
  }
  const { name, ttl_seconds, ...policy } = registerSchema.parse(request);
  const id = `agent_${randomBytes(5).toString("hex")}`;

  const ins = await supabase.from("agents").insert({ id, name, owner, organization_id: organizationId }).select().single();
  if (ins.error) throw new HttpError(500, "db_error", ins.error.message);

  const pol = await supabase.from("policies").insert({ agent_id: id, ...policy }).select().single();
  if (pol.error) {
    await supabase.from("agents").delete().eq("id", id); // don't leave a half-registered agent
    throw new HttpError(500, "db_error", pol.error.message);
  }

  const { token, expires_at } = await issuePassport(ins.data, pol.data, ttl_seconds);
  await audit({
    agentId: id,
    action: "agent_registered",
    decision: "allowed",
    reason: "ok",
    payload: { owner, name, ...policy, ttl_seconds },
  });
  return { agent: ins.data, policy: pol.data, passport: token, expires_at };
}

export async function listAgents(organizationId: string) {
  const { data, error } = await supabase
    .from("agents")
    .select("*, policies(*)")
    .eq("organization_id", organizationId)
    .order("created_at", { ascending: false });
  if (error) throw new HttpError(500, "db_error", error.message);
  return data;
}

export async function getAgent(id: string, organizationId: string) {
  const agent = await getAgentOrThrow(id, organizationId);
  const policy = await getPolicyOrThrow(id, organizationId);
  return { agent, policy };
}

/** New limits => new passport. Bumping token_version kills every older passport. */
export async function updatePolicy(id: string, organizationId: string, actor: string, input: unknown) {
  const { ttl_seconds, ...policy } = policyUpdateSchema.parse(input);
  const agent = await getAgentOrThrow(id, organizationId);
  if (agent.status !== "active") throw new HttpError(409, "agent_revoked");

  const up = await supabase
    .from("policies")
    .upsert({ agent_id: id, organization_id: organizationId, ...policy, updated_at: new Date().toISOString() })
    .select()
    .single();
  if (up.error) throw new HttpError(500, "db_error", up.error.message);

  const version = await bumpVersion(id);
  const { token, expires_at } = await issuePassport(
    { ...agent, token_version: version }, up.data, ttl_seconds
  );
  await audit({
    agentId: id,
    action: "policy_updated",
    decision: "allowed",
    reason: "ok",
    payload: { by: actor, ...policy, token_version: version },
  });
  return { agent: { ...agent, token_version: version }, policy: up.data, passport: token, expires_at };
}

/** Same limits, fresh passport. Use when a passport may have leaked. */
export async function rotatePassport(id: string, organizationId: string, actor: string, input: unknown = {}) {
  const { ttl_seconds } = rotateSchema.parse(input);
  const agent = await getAgentOrThrow(id, organizationId);
  if (agent.status !== "active") throw new HttpError(409, "agent_revoked");
  const policy = await getPolicyOrThrow(id, organizationId);

  const version = await bumpVersion(id);
  const { token, expires_at } = await issuePassport(
    { ...agent, token_version: version }, policy, ttl_seconds
  );
  await audit({
    agentId: id,
    action: "passport_rotated",
    decision: "allowed",
    reason: "ok",
    payload: { by: actor, token_version: version },
  });
  return { agent: { ...agent, token_version: version }, policy, passport: token, expires_at };
}

/** Issue a bounded mission credential without replacing the agent's general passport. */
export async function issueMission(id: string, organizationId: string, actor: string, input: unknown) {
  const missionInput = missionSchema.parse(input);
  const agent = await getAgentOrThrow(id, organizationId);
  if (agent.status !== "active") throw new HttpError(409, "agent_revoked");
  const policy = await getPolicyOrThrow(id, organizationId);
  if (!policy.scopes.includes("purchase")) throw new HttpError(409, "purchase_scope_required");
  if (missionInput.budget > policy.daily_budget) {
    throw new HttpError(400, "mission_budget_exceeds_daily_budget");
  }

  const expiresAt = Math.floor(Date.now() / 1000) + missionInput.ttl_seconds;
  const mission = {
    id: randomUUID(), task: missionInput.task, category: missionInput.category,
    max_quantity: missionInput.max_quantity, budget: missionInput.budget, expires_at: expiresAt,
  };
  const { token, expires_at } = await issuePassport(
    { ...agent }, { ...policy, mission }, missionInput.ttl_seconds
  );
  await audit({
    agentId: id, action: "mission_issued", decision: "allowed", reason: "ok",
    payload: { by: actor, mission_id: mission.id, task: mission.task, category: mission.category,
      max_quantity: mission.max_quantity, budget: mission.budget, expires_at: new Date(expiresAt * 1000).toISOString() },
  });
  return { agent, policy, mission, passport: token, expires_at };
}

/** Kill switch: the agent's very next call fails at pipeline step 2. */
export async function revokeAgent(id: string, organizationId: string, actor: string): Promise<any>;
export async function revokeAgent(id: string, actor: string): Promise<any>;
export async function revokeAgent(id: string, organizationOrActor: string, actor?: string) {
  let organizationId = organizationOrActor;
  if (actor === undefined) {
    actor = organizationOrActor;
    const { data, error } = await supabase.from("agents").select("organization_id").eq("id", id).maybeSingle();
    if (error || !data) throw new HttpError(404, "agent_not_found");
    organizationId = data.organization_id;
  }
  await getAgentOrThrow(id, organizationId);
  const { data, error } = await supabase
    .from("agents").update({ status: "revoked" }).eq("id", id)
    .eq("organization_id", organizationId).select().single();
  if (error) throw new HttpError(500, "db_error", error.message);
  const { error: approvalsError } = await supabase.from("approvals")
    .update({ status: "denied", note: "Agent revoked", decided_at: new Date().toISOString() })
    .eq("agent_id", id).eq("organization_id", organizationId).eq("status", "pending");
  if (approvalsError) throw new HttpError(500, "db_error", approvalsError.message);
  await audit({
    agentId: id,
    action: "agent_revoked",
    decision: "allowed",
    reason: "ok",
    payload: { by: actor },
  });
  return data;
}

async function getLegacyOwnerOrganization(owner: string): Promise<string> {
  const normalizedOwner = owner.trim().toLowerCase();
  const { data: existing, error } = await supabase.from("organizations")
    .select("id").eq("legacy_owner_email", normalizedOwner).maybeSingle();
  if (error) throw new HttpError(500, "workspace_lookup_failed", error.message);
  if (existing) return existing.id;
  const { data, error: createError } = await supabase.from("organizations")
    .insert({ name: `${normalizedOwner.split("@")[0] || "Test"} workspace`, legacy_owner_email: normalizedOwner })
    .select("id").single();
  if (createError) {
    const { data: raced } = await supabase.from("organizations")
      .select("id").eq("legacy_owner_email", normalizedOwner).maybeSingle();
    if (raced) return raced.id;
    throw new HttpError(500, "workspace_create_failed", createError.message);
  }
  return data.id;
}
