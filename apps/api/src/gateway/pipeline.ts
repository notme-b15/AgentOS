import { decodeJwt } from "jose";
import { z } from "zod";
import {
  formatINR, type DenialReason, type GatewayResponse, type PassportClaims,
} from "@agentos/shared";
import { supabase } from "../supabase";
import { authenticatePassport } from "../modules/credentials/service";
import { audit, type AuditEntry } from "../modules/audit/service";
import { markTransactionFailed, reserveSpend, spentToday } from "../modules/ledger/service";
import { getProduct } from "./store";
import { checkRateLimit, recordDenialSignals } from "./guards";
import { createTestPayment, refundTestPayment } from "../modules/payments/stripe";
import {
  budgetSchema, budgetSummary, placeOrder, purchaseSchema, searchProducts, searchSchema,
} from "./tools";

export interface Outcome { status: number; body: GatewayResponse }

const STATUS: Record<DenialReason, number> = {
  invalid_or_expired_token: 401,
  agent_revoked: 401,
  passport_superseded: 401,
  action_not_permitted: 403,
  exceeds_per_txn_limit: 403,
  exceeds_daily_budget: 403,
  rate_limited: 429,
  payment_failed: 402,
  pending_approval: 202,
  invalid_params: 400,
  unknown_product: 404,
  internal_error: 500,
};

interface Ctx { action: string; params: unknown; agentId: string | null; authenticatedAgent?: boolean }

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
  ctx: Ctx, reason: DenialReason, detail?: string, payload: Record<string, unknown> = {}
): Promise<Outcome> {
  await safeAudit({
    agentId: ctx.agentId, action: ctx.action, decision: "blocked", reason,
    payload: { ...payload, detail, params: clip(ctx.params) },
  });
  if (ctx.agentId && ctx.authenticatedAgent) {
    try { await recordDenialSignals(ctx.agentId); }
    catch (e) { console.error("denial signal processing failed", e); }
  }
  return { status: STATUS[reason], body: { ok: false, reason, detail } };
}

async function allow(ctx: Ctx, result: unknown, payload: Record<string, unknown>): Promise<Outcome> {
  await safeAudit({
    agentId: ctx.agentId, action: ctx.action, decision: "allowed", reason: "ok", payload,
  });
  return { status: 200, body: { ok: true, result } };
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
    ctx.authenticatedAgent = true;

    if (await checkRateLimit(claims.sub)) {
      return deny(ctx, "rate_limited", "More than 30 requests were received in the last 60 seconds");
    }

    if (!req.success) {
      return deny(ctx, "invalid_params", "request must be { action, params }");
    }

    // 3
    // Approval lookup is a read attached to the existing purchase permission.
    const requiredScope = ctx.action === "check_approval" ? "purchase" : ctx.action;
    if (!(claims.scopes as string[]).includes(requiredScope)) {
      return deny(ctx, "action_not_permitted", `'${ctx.action}' is not in this passport's scopes`);
    }

    switch (ctx.action) {
      case "search_products": return await handleSearch(ctx);
      case "check_budget":    return await handleBudget(ctx, claims);
      case "purchase":        return await handlePurchase(ctx, claims);
      case "check_approval":  return await handleCheckApproval(ctx, claims);
    }
  } catch (e) {
    console.error("pipeline error (failed closed):", e);
    return deny(ctx, "internal_error", "request failed closed");
  }
  return deny(ctx, "action_not_permitted", "unsupported action");
}

// ---------- handlers ----------

async function handleSearch(ctx: Ctx): Promise<Outcome> {
  const p = searchSchema.safeParse(ctx.params);                       // 4
  if (!p.success) return deny(ctx, "invalid_params", firstIssue(p.error));
  const result = await searchProducts(p.data.query);                  // 7
  return allow(ctx, result, { query: p.data.query, count: result.count });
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

async function handlePurchase(ctx: Ctx, claims: PassportClaims): Promise<Outcome> {
  // 4. parameters (strict: the agent cannot supply its own price)
  const p = purchaseSchema.safeParse(ctx.params);
  if (!p.success) return deny(ctx, "invalid_params", firstIssue(p.error));
  const { product_id, qty } = p.data;

  const product = await getProduct(product_id);   // real price, from the store
  if (!product) return deny(ctx, "unknown_product", `no product '${product_id}'`);

  const total = product.price_paise * qty;
  const base = { product_id, qty, amount: total, merchant: product.merchant };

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

  // 5c. human approval threshold (from the token).
  if (total > claims.approval_threshold) {
    const { data, error } = await supabase.from("approvals")
      .insert({ agent_id: claims.sub, action: "purchase", params: { product_id, qty }, amount: total })
      .select("id").single();
    if (error || !data) throw new Error(`approval insert failed: ${error?.message}`);
    await safeAudit({
      agentId: claims.sub, action: ctx.action, decision: "pending", reason: "pending_approval",
      payload: { ...base, approval_id: data.id, threshold: claims.approval_threshold },
    });
    return {
      status: STATUS.pending_approval,
      body: {
        ok: false, reason: "pending_approval", approval_id: data.id,
        detail: `${formatINR(total)} is above ${formatINR(claims.approval_threshold)}; waiting for human approval`,
      },
    };
  }

  // 6. atomic reservation (guards against two concurrent purchases overspending)
  const txId = await reserveSpend(claims.sub, total, product.merchant, claims.daily_budget);
  if (!txId) {
    return deny(ctx, "exceeds_daily_budget",
      "daily budget was used up by a concurrent purchase", { ...base, limit: claims.daily_budget });
  }

  // 7. execute; if the order fails, release the reserved money
  let result;
  let paymentIntent: { id: string; latest_charge: string | null } | null = null;
  try {
    paymentIntent = await createTestPayment(total, claims.sub, txId);
    result = await placeOrder(claims.sub, product, qty, txId);
  } catch (e) {
    if (paymentIntent) await refundTestPayment(paymentIntent.id, txId);
    const paymentFailed = e instanceof Error && e.message.startsWith("stripe payment failed:");
    await markTransactionFailed(txId, paymentFailed ? "payment_error" : "store_error");
    if (paymentFailed) {
      return deny(ctx, "payment_failed", "Test payment failed; reserved spend was released", {
        ...base, transaction_id: txId,
        ...(paymentIntent ? { payment_intent_id: paymentIntent.id } : {}),
      });
    }
    throw e;
  }

  // 8. audit
  return allow(ctx, result, {
    ...base, transaction_id: txId, order_id: result.order_id,
    ...(paymentIntent ? { payment_intent_id: paymentIntent.id } : {}),
  });
}
