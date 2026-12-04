import { formatINR } from "@agentos/shared";
import { z } from "zod";
import { supabase } from "../../supabase";
import { HttpError } from "../../middleware/errors";
import type { Human } from "../../middleware/humanAuth";
import { audit } from "../audit/service";
import { markTransactionFailed, reserveSpend } from "../ledger/service";
import { resolveConnectorAction } from "../../gateway/connectors/registry";
import "../../gateway/connectors/shopping";
import "../../gateway/connectors/helpdesk";
import type { ConnectorApprovalAction, ConnectorPurchaseAction } from "../../gateway/connectors/contract";
import { createTestPayment, refundTestPayment } from "../payments/stripe";

const idSchema = z.string().uuid();

export async function listApprovals(organizationId: string) {
  const { data, error } = await supabase
    .from("approvals").select("*").eq("organization_id", organizationId).order("created_at", { ascending: false }).limit(200);
  if (error) throw new HttpError(500, "db_error", error.message);
  return data;
}

async function finishDenied(
  approval: any, actor: Human, reason: string, note: string, base: Record<string, unknown>
) {
  const { data, error } = await supabase.from("approvals")
    .update({ status: "denied", note }).eq("id", approval.id)
    .eq("organization_id", approval.organization_id).eq("status", "processing")
    .select().maybeSingle();
  if (error) throw new HttpError(500, "db_error", error.message);
  if (!data) throw new HttpError(409, "approval_claim_lost", "approval is no longer processing");
  await audit({
    agentId: approval.agent_id, action: approval.action, decision: "blocked", reason,
    payload: { ...base, by: actor.email, note },
  });
  return data;
}

/** A pending row can be claimed once; approved is written only after the order exists. */
export async function decideApproval(id: string, human: Human, decision: "approved" | "denied") {
  if (!idSchema.safeParse(id).success) throw new HttpError(400, "invalid_approval_id");

  const { data: approval, error } = await supabase.from("approvals")
    .update({ status: "processing", decided_by: human.id, decided_at: new Date().toISOString(), note: null })
    .eq("id", id).eq("organization_id", human.organizationId).eq("status", "pending").select().maybeSingle();
  if (error) throw new HttpError(500, "db_error", error.message);
  if (!approval) throw new HttpError(409, "not_pending", "approval is already decided or being processed");

  const base = {
    approval_id: id, by: human.email, amount: approval.amount,
    product_id: approval.params?.product_id, qty: approval.params?.qty ?? 1,
  };

  if (decision === "denied") {
    const denied = await finishDenied(approval, human, "approval_denied", `Denied by ${human.email}`, base);
    return denied;
  }

  try {
    const { data: agent, error: agentError } = await supabase
      .from("agents").select("status").eq("id", approval.agent_id)
      .eq("organization_id", human.organizationId).maybeSingle();
    if (agentError) throw new HttpError(500, "db_error", agentError.message);
    if (!agent || agent.status !== "active") {
      return await finishDenied(approval, human, "agent_revoked", "Agent was revoked before approval", base);
    }

    const { data: policy, error: policyError } = await supabase
      .from("policies").select("daily_budget, scopes").eq("agent_id", approval.agent_id)
      .eq("organization_id", human.organizationId).maybeSingle();
    if (policyError) throw new HttpError(500, "db_error", policyError.message);
    if (!policy) {
      return await finishDenied(approval, human, "internal_error", "Agent policy is missing", base);
    }

    const connectorAction = resolveConnectorAction(approval.action);
    if (connectorAction?.mode === "approval") {
      const action = connectorAction as ConnectorApprovalAction;
      if (!policy.scopes.includes(action.scope as any)) {
        return await finishDenied(approval, human, "action_not_permitted", "Agent no longer has this action's permission", base);
      }
      const parsedRequest = action.parseApproval(approval.params);
      if (!parsedRequest.success) {
        return await finishDenied(approval, human, "invalid_params", parsedRequest.detail, base);
      }
      let result: unknown;
      try {
        result = await action.execute(parsedRequest.data, { agentId: approval.agent_id, organizationId: human.organizationId });
      } catch {
        return await finishDenied(approval, human, "internal_error", "Approved action could not be executed", base);
      }
      const { data: completed, error: completeError } = await supabase.from("approvals")
        .update({ status: "approved", result, note: null }).eq("id", id)
        .eq("organization_id", human.organizationId).eq("status", "processing")
        .select().single();
      if (completeError) throw new HttpError(500, "approval_result_save_failed", "Action executed, but its approval result could not be saved");
      await audit({
        agentId: approval.agent_id, action: approval.action, decision: "allowed", reason: "approved_by_human",
        payload: { ...action.audit(parsedRequest.data, result), approval_id: id, by: human.email },
      });
      return completed;
    }
    if (!connectorAction || connectorAction.mode !== "purchase") {
      return await finishDenied(approval, human, "invalid_params", "Approval action is not an executable connector action", base);
    }
    const purchaseAction = connectorAction as ConnectorPurchaseAction;
    const parsedPurchase = purchaseAction.parseApproval(approval.params);
    if (!parsedPurchase.success) {
      return await finishDenied(approval, human, "invalid_params", parsedPurchase.detail, base);
    }
    const prepared = await purchaseAction.prepare(parsedPurchase.data);
    if (!prepared) {
      return await finishDenied(approval, human, "unknown_product", "Requested resource is no longer available", base);
    }
    const qty = prepared.quantity;
    const purchaseBase = { ...prepared.audit, approval_id: id, by: human.email, amount: approval.amount };
    const mission = approval.params?.mission;
    const delegation = approval.params?.delegation;
    if (delegation) {
      const { data: activeDelegation, error: delegationError } = await supabase.from("delegations")
        .select("id, status, owner, specialist_agent_id, expires_at")
        .eq("id", delegation.id).eq("parent_agent_id", approval.agent_id)
        .eq("organization_id", human.organizationId).maybeSingle();
      if (delegationError) throw new HttpError(500, "db_error", delegationError.message);
      if (!activeDelegation || activeDelegation.status !== "active"
        || activeDelegation.specialist_agent_id !== delegation.specialist_agent_id
        || Date.now() >= new Date(activeDelegation.expires_at).getTime()) {
        return await finishDenied(approval, human, "delegation_revoked", "Delegation was revoked or expired before approval", base);
      }
      const { data: target, error: targetError } = await supabase.from("agents")
        .select("status").eq("id", delegation.specialist_agent_id).eq("organization_id", human.organizationId).maybeSingle();
      if (targetError) throw new HttpError(500, "db_error", targetError.message);
      if (!target || target.status !== "active") {
        return await finishDenied(approval, human, "specialist_unavailable", "Specialist is no longer active", base);
      }
      const { data: profile, error: profileError } = await supabase.from("specialist_registry")
        .select("agent_id, category").eq("agent_id", delegation.specialist_agent_id).eq("organization_id", human.organizationId).maybeSingle();
      if (profileError) throw new HttpError(500, "db_error", profileError.message);
      if (!profile || profile.category !== mission?.category) {
        return await finishDenied(approval, human, "specialist_unavailable", "Specialist left the verified category or private network", base);
      }
      const { data: specialistPolicy, error: specialistPolicyError } = await supabase.from("policies")
        .select("scopes").eq("agent_id", delegation.specialist_agent_id).eq("organization_id", human.organizationId).maybeSingle();
      if (specialistPolicyError) throw new HttpError(500, "db_error", specialistPolicyError.message);
      if (!specialistPolicy?.scopes.includes("purchase")) {
        return await finishDenied(approval, human, "specialist_unavailable", "Specialist no longer has purchase permission", base);
      }
    }
    if (mission) {
      if (!Number.isInteger(mission.expires_at) || Date.now() >= mission.expires_at * 1000) {
        return await finishDenied(approval, human, "mission_expired", "Mission expired before approval", base);
      }
      if (prepared.category !== mission.category || qty > mission.max_quantity
        || prepared.amountPaise > mission.budget) {
        return await finishDenied(approval, human, "mission_constraints_changed", "Purchase no longer satisfies mission limits", base);
      }
    }
    const total = prepared.amountPaise;
    if (total !== approval.amount) {
      return await finishDenied(
        approval, human, "price_changed",
        `Price changed from ${formatINR(approval.amount ?? 0)} to ${formatINR(total)}`, base
      );
    }

    // The threshold is overridden by human approval. The daily limit is not.
    const transactionId = await reserveSpend(approval.agent_id, total, prepared.merchant, policy.daily_budget);
    if (!transactionId) {
      return await finishDenied(
        approval, human, "exceeds_daily_budget", "Daily budget no longer covers this purchase", base
      );
    }

    let result;
    let paymentIntent: { id: string; latest_charge: string | null } | null = null;
    try {
      paymentIntent = await createTestPayment(total, approval.agent_id, transactionId);
      result = await purchaseAction.execute(parsedPurchase.data, prepared,
        { agentId: approval.agent_id, organizationId: human.organizationId, transactionId });
    } catch (e) {
      if (paymentIntent) await refundTestPayment(paymentIntent.id, transactionId);
      const stripeFailed = e instanceof Error && e.message.startsWith("stripe payment failed:");
      await markTransactionFailed(transactionId, stripeFailed ? "payment_error" : "store_error");
      const note = stripeFailed
        ? "Test payment failed; reserved spend was released"
        : "Order could not be placed; reserved spend was released";
      return await finishDenied(approval, human, stripeFailed ? "payment_failed" : "internal_error", note, base);
    }

    const resultRecord = result as Record<string, unknown>;
    if (paymentIntent) result = { ...resultRecord, payment_intent_id: paymentIntent.id };

    const { data: completed, error: completeError } = await supabase.from("approvals")
      .update({ status: "approved", result, note: null }).eq("id", id)
      .eq("organization_id", human.organizationId).eq("status", "processing")
      .select().single();
    if (completeError) {
      // Do not change the row to denied after the external order has succeeded.
      throw new HttpError(500, "approval_result_save_failed", "Order placed, but approval result could not be saved");
    }
    await audit({
      agentId: approval.agent_id, action: approval.action, decision: "allowed", reason: "approved_by_human",
      payload: {
        ...purchaseBase, transaction_id: transactionId, order_id: resultRecord.order_id,
        ...(paymentIntent ? { payment_intent_id: paymentIntent.id } : {}),
      },
    });
    return completed;
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(500, "approval_execution_failed", "Approval could not be completed");
  }
}
