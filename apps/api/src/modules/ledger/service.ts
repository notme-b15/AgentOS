import { supabase } from "../../supabase";

/** Spent so far in the current budget day (IST), approved purchases only. */
export async function spentToday(agentId: string): Promise<number> {
  const { data, error } = await supabase.rpc("spent_today", { p_agent: agentId });
  if (error || typeof data !== "number") {
    throw new Error(`spent_today failed: ${error?.message ?? "no number returned"}`);
  }
  return data;
}

/**
 * Atomic check-and-record (per-agent lock in SQL). Returns the new transaction id,
 * or null when the purchase would exceed the daily budget.
 */
export async function reserveSpend(
  agentId: string, amount: number, merchant: string, dailyBudget: number
): Promise<string | null> {
  const { data, error } = await supabase.rpc("reserve_spend", {
    p_agent: agentId, p_amount: amount, p_merchant: merchant, p_budget: dailyBudget,
  });
  if (error) throw new Error(`reserve_spend failed: ${error.message}`);
  return (data as string | null) ?? null;
}

export type MissionReservation = "ok" | "expired" | "quantity" | "budget" | "mismatch";

export async function missionUsage(missionId: string, agentId: string): Promise<{ spent: number; quantity: number }> {
  const { data, error } = await supabase.rpc("get_mission_usage", { p_mission: missionId, p_agent: agentId });
  if (error || !data || typeof data.spent !== "number" || typeof data.quantity !== "number") {
    throw new Error(`get_mission_usage failed: ${error?.message ?? "invalid result"}`);
  }
  return data as { spent: number; quantity: number };
}

/** Atomic cumulative mission spend/quantity reservation; limits are bound to mission_id. */
export async function reserveMissionUsage(input: {
  missionId: string; agentId: string; amount: number; quantity: number;
  budget: number; maxQuantity: number; expiresAt: string;
}): Promise<MissionReservation> {
  const { data, error } = await supabase.rpc("reserve_mission_usage", {
    p_mission: input.missionId, p_agent: input.agentId, p_amount: input.amount,
    p_quantity: input.quantity, p_budget: input.budget, p_max_quantity: input.maxQuantity,
    p_expires_at: input.expiresAt,
  });
  if (error || typeof data !== "string") {
    throw new Error(`reserve_mission_usage failed: ${error?.message ?? "no result returned"}`);
  }
  return data as MissionReservation;
}

/** The order failed after we reserved the money: release it. */
export async function markTransactionFailed(id: string, reason: string) {
  const { error } = await supabase
    .from("transactions").update({ status: "denied", reason }).eq("id", id);
  if (error) console.error("could not release failed transaction", id, error.message);
}
