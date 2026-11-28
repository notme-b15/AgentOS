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

/** The order failed after we reserved the money: release it. */
export async function markTransactionFailed(id: string, reason: string) {
  const { error } = await supabase
    .from("transactions").update({ status: "denied", reason }).eq("id", id);
  if (error) console.error("could not release failed transaction", id, error.message);
}
