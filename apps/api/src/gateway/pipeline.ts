import { decodeJwt } from "jose";
import { z } from "zod";
import { HttpError } from "../middleware/errors";
import {
  DENIAL_REASONS, PRODUCT_CATEGORIES, formatINR, type DelegationClaims, type DenialReason, type GatewayResponse, type PassportClaims,
} from "@agentos/shared";
import { supabase } from "../supabase";
import { authenticatePassport } from "../modules/credentials/service";
import { audit, type AuditEntry } from "../modules/audit/service";
import { markTransactionFailed, reserveMissionUsage, reserveSpend, spentToday } from "../modules/ledger/service";
import { checkRateLimit, recordDenialSignals } from "./guards";
import { assessPurchaseRisk, recordFirewallAlert, type FirewallAssessment } from "./firewall";
import { delegateTask, discoverSpecialists } from "../modules/network/service";
import { createTestPayment, refundTestPayment } from "../modules/payments/stripe";
import { budgetSchema, budgetSummary } from "./tools";
import { resolveConnectorAction } from "./connectors/registry";
import "./connectors/shopping";
import type {
  ConnectorApprovalAction, ConnectorPurchaseAction, ConnectorReadAction, ConnectorWriteAction,
} from "./connectors/contract";
import "./connectors/helpdesk";

export interface Outcome { status: number; body: GatewayResponse }

const STATUS: Record<DenialReason, number> = {
  invalid_or_expired_token: 401,
  agent_revoked: 401,
  passport_superseded: 401,
  action_not_permitted: 403,
  exceeds_per_txn_limit: 403,
  exceeds_daily_budget: 403,
  mission_category_mismatch: 403,
  mission_quantity_exceeded: 403,
  mission_budget_exceeded: 403,
  mission_expired: 401,
  mission_constraints_changed: 403,
  delegation_revoked: 401,
  specialist_unavailable: 403,
  delegation_scope_exceeds_parent: 403,
  delegation_scope_not_supported: 403,
  delegation_budget_exceeds_parent: 400,
  delegation_budget_exceeds_specialist: 400,
  delegation_exceeds_parent_mission: 400,
  delegation_category_exceeds_parent: 403,
  delegation_expiry_exceeds_parent: 400,
  nested_delegation_not_allowed: 403,
  invalid_delegation_target: 400,
  specialist_not_found: 404,
  firewall_hold: 202,
  firewall_blocked: 403,
  rate_limited: 429,
  payment_failed: 402,
  pending_approval: 202,
  invalid_params: 400,
  unknown_product: 404,
  unknown_ticket: 404,
  internal_error: 500,
};

interface Ctx { action: string; params: unknown; agentId: string | null; organizationId?: string; authenticatedAgent?: boolean; delegation?: DelegationClaims }

const requestSchema = z.object({
  action: z.string().min(1).max(64),
  params: z.record(z.unknown()).default({}),
});

// ---------- helpers ----------

// Never let attacker-controlled input bloat the audit log
const clip = (v: unknown) => {
  try { return (JSON.stringify(v) ?? "").length > 800 ? { truncated: true } : v; }
  catch { return { unserialisable: true }; }
};

// A failed audit write must not crash the request; it is loudly logged instead.
async function safeAudit(entry: AuditEntry) {
  try { await audit(entry); } catch (e) { console.error("AUDIT WRITE FAILED", e); }
}

async function deny(
  ctx: Ctx, reason: DenialReason, detail?: string, payload: Record<string, unknown> = {},
  firewall?: FirewallAssessment,
): Promise<Outcome> {
  await safeAudit({
    agentId: ctx.agentId, action: ctx.action, decision: "blocked", reason,
    payload: { ...payload, ...(ctx.delegation ? { delegated_by: ctx.delegation } : {}),
      ...(firewall ? { firewall } : {}), detail, params: clip(ctx.params) },
  });
  if (ctx.agentId && ctx.authenticatedAgent) {
    try { await recordDenialSignals(ctx.agentId); }
    catch (e) { console.error("denial signal processing failed", e); }
  }
  if (firewall?.outcome === "block" && ctx.agentId) {
    try { await recordFirewallAlert(ctx.agentId, firewall); }
    catch (e) { console.error("firewall alert write failed", e); }
  }
  return { status: STATUS[reason], body: {
    ok: false, reason, detail,
    ...(firewall ? { firewall: {
      outcome: firewall.outcome, summary: firewall.summary,
      signal_count: firewall.signal_count, window_seconds: firewall.window_seconds,
    } } : {}),
  } };
}

async function allow(
  ctx: Ctx, result: unknown, payload: Record<string, unknown>, firewall?: FirewallAssessment,
): Promise<Outcome> {
  await safeAudit({
    agentId: ctx.agentId, action: ctx.action, decision: "allowed", reason: "ok",
    payload: { ...payload, ...(ctx.delegation ? { delegated_by: ctx.delegation } : {}),
      ...(firewall ? { firewall } : {}) },
  });
  return { status: 200, body: { ok: true, result, ...(firewall ? { firewall: {
    outcome: firewall.outcome, summary: firewall.summary,
    signal_count: firewall.signal_count, window_seconds: firewall.window_seconds,
  } } : {}) } };
}

const firstIssue = (e: z.ZodError) => {
  const i = e.issues[0];
  return i ? `${i.path.join(".") || "request"}: ${i.message}` : "invalid request";
};

const unverifiedSub = (token: string) => {
  try { const s = decodeJwt(token).sub; return typeof s === "string" ? s.slice(0, 64) : undefined; }
  catch { return undefined; }
};

// ---------- THE checkpoint ----------
/**
 * Every agent action passes through here, in this order. One decision audit entry per request;
 * repeated-denial alerts are additional system audit entries.
 *   1. Passport signature, expiry, claim shape      (from the token)
 *   2. Agent active, token version current          (credentials lookup)
 *   2b. Rate guard and denial counters              (audit queries, demo-scale)
 *   3. Action is in the passport's scopes           (from the token)
 *   4. Parameters are well-formed and allowed
 *   5. Spending policy: per-transaction cap, daily budget, approval threshold (token limits)
 *   6. Atomic budget reservation                    (SQL, per-agent lock)
 *   7. Execute
 *   8. Audit
 * Fail closed: any unexpected error is a denial.
 */
export async function runPipeline(token: string, body: unknown): Promise<Outcome> {
  const ctx: Ctx = { action: "unknown", params: {}, agentId: null };
  try {
    const req = requestSchema.safeParse(body);
    if (req.success) { ctx.action = req.data.action; ctx.params = req.data.params; }

    // 1 + 2
    const auth = await authenticatePassport(token);
    if (!auth.ok) {
      ctx.agentId = auth.agentId ?? null;
      return deny(ctx, auth.reason, undefined,
        auth.agentId ? {} : { unverified_sub: unverifiedSub(token) });
    }
    const claims = auth.claims;
    ctx.agentId = claims.sub;
    ctx.organizationId = claims.organization_id;
    ctx.authenticatedAgent = true;
    ctx.delegation = claims.delegation;

    if (await checkRateLimit(claims.sub)) {
      return deny(ctx, "rate_limited", "More than 30 requests were received in the last 60 seconds");
    }

    if (!req.success) {
      return deny(ctx, "invalid_params", "request must be { action, params }");
    }

    // 3
    // Approval lookup is a read attached to the existing purchase permission.
    const connectorAction = resolveConnectorAction(ctx.action);
    const requiredScope = connectorAction?.scope ?? (ctx.action === "check_approval" ? "purchase"
      : ["discover_specialists", "delegate_task"].includes(ctx.action) ? "delegate" : ctx.action);
    if (!(claims.scopes as string[]).includes(requiredScope)) {
      return deny(ctx, "action_not_permitted", `'${ctx.action}' is not in this passport's scopes`);
    }

    // Connectors own domain schemas and execution. The pipeline still owns identity,
    // scope, rate, mission, budget, approval, firewall, and audit enforcement.
    if (connectorAction?.mode === "read" || connectorAction?.mode === "write") {
      return await handleConnectorRead(ctx, connectorAction);
    }
    if (connectorAction?.mode === "approval") return await handleConnectorApproval(ctx, connectorAction);
    if (connectorAction?.mode === "purchase") return await handlePurchase(ctx, claims, connectorAction);

    switch (ctx.action) {
      case "check_budget":    return await handleBudget(ctx, claims);
      case "check_approval":  return await handleCheckApproval(ctx, claims);
      case "discover_specialists": return await handleDiscoverSpecialists(ctx, claims);
      case "delegate_task": return await handleDelegateTask(ctx, claims);
    }
  } catch (e) {
    console.error("pipeline error (failed closed):", e);
    return deny(ctx, "internal_error", "request failed closed");
  }
  return deny(ctx, "action_not_permitted", "unsupported action");
}

// ---------- handlers ----------

async function handleConnectorRead(
  ctx: Ctx, action: ConnectorReadAction | ConnectorWriteAction,
): Promise<Outcome> {
  const parsed = action.parse(ctx.params);                            // 4
  if (!parsed.success) return deny(ctx, "invalid_params", parsed.detail);
  let result: unknown;
  try { result = await action.execute(parsed.data, { agentId: ctx.agentId!, organizationId: ctx.organizationId! }); } // 7
  catch (e) {
    if (e instanceof HttpError && e.code in DENIAL_REASONS) {
      return deny(ctx, e.code as DenialReason, e.message);
    }
    throw e;
  }
  return allow(ctx, result, action.audit(parsed.data, result));
}

async function handleConnectorApproval(ctx: Ctx, action: ConnectorApprovalAction): Promise<Outcome> {
  const parsed = action.parse(ctx.params);
  if (!parsed.success) return deny(ctx, "invalid_params", parsed.detail);
  const params = { ...action.approvalParams(parsed.data), request_summary: action.summary(parsed.data) };
  const { data, error } = await supabase.from("approvals")
    .insert({ agent_id: ctx.agentId, action: ctx.action, params, amount: 0 })
    .select("id").single();
  if (error || !data) throw new Error(`approval insert failed: ${error?.message}`);
  await safeAudit({
    agentId: ctx.agentId, action: ctx.action, decision: "pending", reason: "pending_approval",
    payload: { ...action.audit(parsed.data), approval_id: data.id, approval_required: true },
  });
  return {
    status: STATUS.pending_approval,
    body: { ok: false, reason: "pending_approval", approval_id: data.id, detail: action.summary(parsed.data) },
  };
}

async function handleBudget(ctx: Ctx, claims: PassportClaims): Promise<Outcome> {
  const p = budgetSchema.safeParse(ctx.params);                       // 4
  if (!p.success) return deny(ctx, "invalid_params", firstIssue(p.error));
  const result = await budgetSummary(claims.sub, claims);             // 7
  return allow(ctx, result, { spent_today: result.spent_today_paise });
}

async function handleCheckApproval(ctx: Ctx, claims: PassportClaims): Promise<Outcome> {
  const p = z.object({ approval_id: z.string().uuid() }).strict().safeParse(ctx.params);
  if (!p.success) return deny(ctx, "invalid_params", firstIssue(p.error));
  const { data, error } = await supabase.from("approvals")
    .select("agent_id, status, amount, result, note")
    .eq("id", p.data.approval_id).maybeSingle();
  if (error) throw new Error(`approval lookup failed: ${error.message}`);
  if (!data || data.agent_id !== claims.sub) {
    return deny(ctx, "invalid_params", "no such approval");
  }
  return allow(ctx, {
    status: data.status, amount: data.amount, result: data.result, note: data.note,
  }, { approval_id: p.data.approval_id });
}

async function handleDiscoverSpecialists(ctx: Ctx, claims: PassportClaims): Promise<Outcome> {
  const p = z.object({ category: z.enum(PRODUCT_CATEGORIES).optional() }).strict().safeParse(ctx.params);
  if (!p.success) return deny(ctx, "invalid_params", firstIssue(p.error));
  const result = await discoverSpecialists(claims.organization_id!, p.data.category);
  return allow(ctx, result, { category: p.data.category ?? null, count: result.count });
}

async function handleDelegateTask(ctx: Ctx, claims: PassportClaims): Promise<Outcome> {
  const p = z.object({
    specialist_agent_id: z.string().min(1).max(64), task: z.string().trim().min(3).max(160),
    scopes: z.array(z.enum(["search_products", "purchase", "check_budget"])).min(1)
      .refine((scopes) => scopes.includes("purchase")),
    budget: z.number().int().positive(), max_quantity: z.number().int().min(1).max(100),
    ttl_seconds: z.number().int().min(60).max(24 * 3600).default(15 * 60),
  }).strict().safeParse(ctx.params);
  if (!p.success) return deny(ctx, "invalid_params", firstIssue(p.error));
  try {
    const result = await delegateTask(claims, p.data);
    return allow(ctx, result, { specialist_agent_id: p.data.specialist_agent_id,
      task: p.data.task, delegated_scopes: p.data.scopes, budget: p.data.budget,
      mission_id: result.mission.id, expires_at: result.expires_at });
  } catch (e) {
    if (e instanceof HttpError && e.code in DENIAL_REASONS) {
      return deny(ctx, e.code as DenialReason, e.message);
    }
    throw e;
  }
}

async function handlePurchase(
  ctx: Ctx, claims: PassportClaims, action: ConnectorPurchaseAction,
): Promise<Outcome> {
  // 4. The connector validates input and supplies trusted price/category/resource facts.
  const parsed = action.parse(ctx.params);
  if (!parsed.success) return deny(ctx, "invalid_params", parsed.detail);
  const prepared = await action.prepare(parsed.data);
  if (!prepared) return deny(ctx, "unknown_product", action.notFoundDetail?.(parsed.data)
    ?? `no resource for action '${ctx.action}'`);
  const { quantity: qty, amountPaise: total } = prepared;
  const base = prepared.audit;
  const firewall = await assessPurchaseRisk(claims.sub);
  if (firewall.outcome === "block") {
    return deny(ctx, "firewall_blocked", firewall.summary, base, firewall);
  }

  // Mission constraints are signed into the passport; category comes from trusted catalog data.
  const mission = claims.mission;
  if (mission) {
    if (Date.now() >= mission.expires_at * 1000) {
      return deny(ctx, "mission_expired", "This mission has expired", { ...base, mission_id: mission.id });
    }
    if (prepared.category !== mission.category) {
      return deny(ctx, "mission_category_mismatch",
        `Resource category '${prepared.category}' is outside mission category '${mission.category}'`,
        { ...base, mission_id: mission.id, category: prepared.category });
    }
  }

  // 5a. per-transaction cap (from the token)
  if (total > claims.max_per_txn) {
    return deny(ctx, "exceeds_per_txn_limit",
      `${formatINR(total)} > per-purchase limit ${formatINR(claims.max_per_txn)}`,
      { ...base, limit: claims.max_per_txn });
  }

  // 5b. daily budget, read-only pre-check so an unaffordable purchase never reaches a human
  const spent = await spentToday(claims.sub);
  if (spent + total > claims.daily_budget) {
    return deny(ctx, "exceeds_daily_budget",
      `${formatINR(spent)} spent today + ${formatINR(total)} > daily budget ${formatINR(claims.daily_budget)}`,
      { ...base, spent_today: spent, limit: claims.daily_budget });
  }

  // Reserve before approval/execution so concurrent calls and pending approvals share one cap.
  if (mission) {
    const reservation = await reserveMissionUsage({
      missionId: mission.id, agentId: claims.sub, amount: total, quantity: qty,
      budget: mission.budget, maxQuantity: mission.max_quantity,
      expiresAt: new Date(mission.expires_at * 1000).toISOString(),
    });
    if (reservation !== "ok") {
      const reason: DenialReason = reservation === "expired" ? "mission_expired"
        : reservation === "quantity" ? "mission_quantity_exceeded"
          : reservation === "budget" ? "mission_budget_exceeded" : "internal_error";
      return deny(ctx, reason, `Mission reservation failed: ${reservation}`, { ...base, mission_id: mission.id });
    }
    const parentMission = claims.delegation?.parent_mission;
    if (parentMission) {
      const parentReservation = await reserveMissionUsage({
        missionId: parentMission.id, agentId: claims.sub, amount: total, quantity: qty,
        budget: parentMission.budget, maxQuantity: parentMission.max_quantity,
        expiresAt: new Date(parentMission.expires_at * 1000).toISOString(),
      });
      if (parentReservation !== "ok") {
        const reason: DenialReason = parentReservation === "expired" ? "mission_expired"
          : parentReservation === "quantity" ? "mission_quantity_exceeded"
            : parentReservation === "budget" ? "mission_budget_exceeded" : "internal_error";
        return deny(ctx, reason, `Parent mission reservation failed: ${parentReservation}`,
          { ...base, mission_id: parentMission.id, delegated_mission_id: mission.id });
      }
    }
  }

  // 5c. human approval threshold (from the token).
  if (firewall.outcome === "hold" || total > claims.approval_threshold) {
    const firewallHold = firewall.outcome === "hold";
    const { data, error } = await supabase.from("approvals")
      .insert({ agent_id: claims.sub, action: ctx.action, params: {
        ...prepared.approvalParams,
        ...(mission ? { mission: {
          id: mission.id, category: mission.category, expires_at: mission.expires_at,
          budget: mission.budget, max_quantity: mission.max_quantity,
        } } : {}),
        ...(firewallHold ? { firewall: {
          rule: firewall.rule, summary: firewall.summary,
          signal_count: firewall.signal_count, window_seconds: firewall.window_seconds,
          signals: firewall.signals,
        } } : {}),
        ...(claims.delegation ? { delegation: {
          id: claims.delegation.id, specialist_agent_id: claims.delegation.specialist_agent_id,
        } } : {}),
      }, amount: total })
      .select("id").single();
    if (error || !data) throw new Error(`approval insert failed: ${error?.message}`);
    await safeAudit({
      agentId: claims.sub, action: ctx.action, decision: "pending",
      reason: firewallHold ? "firewall_hold" : "pending_approval",
      payload: { ...base, ...(claims.delegation ? { delegated_by: claims.delegation } : {}),
        approval_id: data.id, threshold: claims.approval_threshold,
        ...(firewallHold ? { firewall } : {}) },
    });
    if (firewallHold) {
      try { await recordFirewallAlert(claims.sub, firewall); }
      catch (e) { console.error("firewall alert write failed", e); }
    }
    return {
      status: STATUS.pending_approval,
      body: {
        ok: false, reason: firewallHold ? "firewall_hold" : "pending_approval", approval_id: data.id,
        detail: firewallHold ? firewall.summary
          : `${formatINR(total)} is above ${formatINR(claims.approval_threshold)}; waiting for human approval`,
        ...(firewallHold ? { firewall: {
          outcome: "hold" as const, summary: firewall.summary,
          signal_count: firewall.signal_count, window_seconds: firewall.window_seconds,
        } } : {}),
      },
    };
  }

  // 6. atomic reservation (guards against two concurrent purchases overspending)
  const txId = await reserveSpend(claims.sub, total, prepared.merchant, claims.daily_budget);
  if (!txId) {
    return deny(ctx, "exceeds_daily_budget",
      "daily budget was used up by a concurrent purchase", { ...base, limit: claims.daily_budget });
  }

  // 7. execute; if the order fails, release the reserved money
  let result;
  let paymentIntent: { id: string; latest_charge: string | null } | null = null;
  try {
    paymentIntent = await createTestPayment(total, claims.sub, txId);
    result = await action.execute(parsed.data, prepared, {
      agentId: claims.sub, organizationId: claims.organization_id!, transactionId: txId,
    });
  } catch (e) {
    if (paymentIntent) await refundTestPayment(paymentIntent.id, txId);
    const paymentFailed = e instanceof Error && e.message.startsWith("stripe payment failed:");
    await markTransactionFailed(txId, paymentFailed ? "payment_error" : "store_error");
    if (paymentFailed) {
      return deny(ctx, "payment_failed", "Test payment failed; reserved spend was released", {
        ...base, transaction_id: txId,
        ...(paymentIntent ? { payment_intent_id: paymentIntent.id } : {}),
      }, firewall);
    }
    throw e;
  }

  // 8. audit
  const resultRecord = result as Record<string, unknown>;
  return allow(ctx, result, {
    ...base, transaction_id: txId, order_id: resultRecord.order_id,
    ...(paymentIntent ? { payment_intent_id: paymentIntent.id } : {}),
  }, firewall);
}
