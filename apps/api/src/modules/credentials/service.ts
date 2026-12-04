import { randomUUID } from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
import { z } from "zod";
import { PASSPORT_ISSUER, PRODUCT_CATEGORIES, SCOPES, type DelegationClaims, type DenialReason, type MissionClaims, type PassportClaims } from "@agentos/shared";
import { getKeys } from "../../crypto/keys";
import { supabase } from "../../supabase";

export const DEFAULT_TTL_SECONDS = 2 * 60 * 60;

/** A token can be validly SIGNED yet malformed, so claims are checked too. */
const claimsSchema = z.object({
  sub: z.string().min(1),
  scopes: z.array(z.enum(SCOPES)),
  max_per_txn: z.number().int().nonnegative(),
  daily_budget: z.number().int().nonnegative(),
  approval_threshold: z.number().int().nonnegative(),
  mission: z.object({
    id: z.string().uuid(), task: z.string().min(3), category: z.enum(PRODUCT_CATEGORIES),
    max_quantity: z.number().int().positive(), budget: z.number().int().positive(),
    expires_at: z.number().int().positive(),
  }).optional(),
  delegation: z.object({
    id: z.string().uuid(), specialist_agent_id: z.string().min(1), mission_id: z.string().uuid(),
    parent_mission: z.object({
      id: z.string().uuid(), task: z.string().min(3), category: z.enum(PRODUCT_CATEGORIES),
      max_quantity: z.number().int().positive(), budget: z.number().int().positive(),
      expires_at: z.number().int().positive(),
    }).optional(),
  }).optional(),
  owner: z.string(),
  organization_id: z.string().uuid().optional(),
  ver: z.number().int().positive(),
  jti: z.string().optional(),
  iss: z.string().optional(),
  iat: z.number().optional(),
  exp: z.number().optional(),
});

export interface PassportAgent { id: string; owner: string; organization_id?: string; token_version: number }
export interface PassportPolicy {
  scopes: string[];
  max_per_txn: number;
  daily_budget: number;
  approval_threshold: number;
  mission?: MissionClaims;
  delegation?: DelegationClaims;
}

/** Sign a passport. Scopes and limits are baked INTO the token. */
export async function issuePassport(
  agent: PassportAgent,
  policy: PassportPolicy,
  ttlSeconds = DEFAULT_TTL_SECONDS
) {
  const { priv } = await getKeys();
  const token = await new SignJWT({
    scopes: policy.scopes,
    max_per_txn: policy.max_per_txn,
    daily_budget: policy.daily_budget,
    approval_threshold: policy.approval_threshold,
    ...(policy.mission ? { mission: policy.mission } : {}),
    ...(policy.delegation ? { delegation: policy.delegation } : {}),
    owner: agent.owner,
    ...(agent.organization_id ? { organization_id: agent.organization_id } : {}),
    ver: agent.token_version,
  })
    .setProtectedHeader({ alg: "EdDSA", typ: "JWT" })
    .setSubject(agent.id)
    .setIssuer(PASSPORT_ISSUER)
    .setJti(randomUUID())
    .setIssuedAt()
    .setExpirationTime(`${ttlSeconds}s`)
    .sign(priv);

  return { token, expires_at: new Date(Date.now() + ttlSeconds * 1000).toISOString() };
}

/** Cryptographic check only: signature, issuer, expiry, claim shape. No database. */
export async function verifyPassport(token: string): Promise<PassportClaims> {
  const { pub } = await getKeys();
  const { payload } = await jwtVerify(token, pub, {
    issuer: PASSPORT_ISSUER,
    algorithms: ["EdDSA"],
  });
  return claimsSchema.parse(payload) as PassportClaims;
}

export type AuthResult =
  | { ok: true; claims: PassportClaims }
  | { ok: false; reason: DenialReason; agentId?: string }; // agentId only when the signature verified

/**
 * Steps 1 and 2 of the gateway pipeline (reused in Phase 3):
 *   1. signature + expiry + claim shape  -> from the token itself
 *   2. agent still active, token version current -> the ONLY database lookup
 * Fails closed: any unexpected error is a denial.
 */
export async function authenticatePassport(token: string): Promise<AuthResult> {
  let claims: PassportClaims;
  try {
    claims = await verifyPassport(token);
  } catch {
    return { ok: false, reason: "invalid_or_expired_token" };
  }

  const { data: agent, error } = await supabase
    .from("agents")
    .select("status, token_version, organization_id")
    .eq("id", claims.sub)
    .maybeSingle();

  if (error) return { ok: false, reason: "internal_error", agentId: claims.sub };
  if (!agent || agent.status !== "active") return { ok: false, reason: "agent_revoked", agentId: claims.sub };
  if (claims.organization_id && claims.organization_id !== agent.organization_id) {
    return { ok: false, reason: "invalid_or_expired_token", agentId: claims.sub };
  }
  claims.organization_id = agent.organization_id;
  if (agent.token_version !== claims.ver) return { ok: false, reason: "passport_superseded", agentId: claims.sub };

  if (claims.delegation) {
    const { data: delegation, error: delegationError } = await supabase.from("delegations")
      .select("id, owner, organization_id, parent_agent_id, specialist_agent_id, mission_id, status, expires_at")
      .eq("id", claims.delegation.id).maybeSingle();
    if (delegationError) return { ok: false, reason: "internal_error", agentId: claims.sub };
    if (!delegation || delegation.status !== "active" || delegation.owner !== claims.owner
      || delegation.parent_agent_id !== claims.sub || delegation.specialist_agent_id !== claims.delegation.specialist_agent_id
      || delegation.mission_id !== claims.delegation.mission_id || claims.mission?.id !== delegation.mission_id
      || Date.now() >= new Date(delegation.expires_at).getTime()) {
      return { ok: false, reason: "delegation_revoked", agentId: claims.sub };
    }
    const { data: profile, error: profileError } = await supabase.from("specialist_registry")
      .select("agent_id, verified_at, category").eq("agent_id", delegation.specialist_agent_id)
      .eq("organization_id", delegation.organization_id).maybeSingle();
    if (profileError) return { ok: false, reason: "internal_error", agentId: claims.sub };
    if (!profile?.verified_at || profile.category !== claims.mission?.category) {
      return { ok: false, reason: "specialist_unavailable", agentId: claims.sub };
    }
    const { data: specialist, error: specialistError } = await supabase.from("agents")
      .select("status").eq("id", delegation.specialist_agent_id).eq("organization_id", delegation.organization_id).maybeSingle();
    if (specialistError) return { ok: false, reason: "internal_error", agentId: claims.sub };
    if (!specialist || specialist.status !== "active") return { ok: false, reason: "specialist_unavailable", agentId: claims.sub };
    const { data: specialistPolicy, error: specialistPolicyError } = await supabase.from("policies")
      .select("scopes").eq("agent_id", delegation.specialist_agent_id).eq("organization_id", delegation.organization_id).maybeSingle();
    if (specialistPolicyError) return { ok: false, reason: "internal_error", agentId: claims.sub };
    if (!specialistPolicy?.scopes.includes("purchase")) return { ok: false, reason: "specialist_unavailable", agentId: claims.sub };
  }

  return { ok: true, claims };
}
