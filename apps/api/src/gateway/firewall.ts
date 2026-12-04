import { supabase } from "../supabase";
import { audit } from "../modules/audit/service";

const WINDOW_SECONDS = 5 * 60;
const HOLD_AT = 2;
const BLOCK_AT = 4;
const SIGNAL_REASONS = [
  "invalid_params", "action_not_permitted", "exceeds_per_txn_limit", "exceeds_daily_budget",
  "mission_category_mismatch", "mission_quantity_exceeded", "mission_budget_exceeded", "rate_limited",
] as const;

export interface FirewallSignal { reason: string; at: string }
export interface FirewallAssessment {
  outcome: "allow" | "hold" | "block";
  rule: "repeat_purchase_denials" | null;
  window_seconds: number;
  signal_count: number;
  signals: FirewallSignal[];
  summary: string;
}

/** Write one deduplicated, human-readable dashboard alert for each outcome per 10 minutes. */
export async function recordFirewallAlert(agentId: string, assessment: FirewallAssessment) {
  if (assessment.outcome === "allow") return;
  const reason = assessment.outcome === "hold" ? "firewall_hold" : "firewall_blocked";
  const { count, error } = await supabase.from("audit_log")
    .select("id", { count: "exact", head: true })
    .eq("agent_id", agentId).eq("action", "firewall_alert").eq("reason", reason)
    .gte("created_at", new Date(Date.now() - 10 * 60 * 1000).toISOString());
  if (error) throw new Error(`firewall alert lookup failed: ${error.message}`);
  if (count) return;
  await audit({
    agentId, action: "firewall_alert",
    decision: assessment.outcome === "hold" ? "pending" : "blocked",
    reason, payload: { firewall: assessment },
  });
}

/** Deterministic behavior rule: escalating recent purchase denials raise scrutiny. */
export async function assessPurchaseRisk(agentId: string): Promise<FirewallAssessment> {
  const since = new Date(Date.now() - WINDOW_SECONDS * 1000).toISOString();
  const { data, error } = await supabase.from("audit_log")
    .select("reason, created_at")
    .eq("agent_id", agentId).eq("action", "purchase").eq("decision", "blocked")
    .in("reason", [...SIGNAL_REASONS])
    .gte("created_at", since)
    .order("created_at", { ascending: false })
    .limit(20);
  if (error) throw new Error(`firewall signal lookup failed: ${error.message}`);

  const signals = (data ?? []).map((row) => ({ reason: row.reason ?? "unknown", at: row.created_at }));
  const count = signals.length;
  const outcome = count >= BLOCK_AT ? "block" : count >= HOLD_AT ? "hold" : "allow";
  const counts = new Map<string, number>();
  for (const signal of signals) counts.set(signal.reason, (counts.get(signal.reason) ?? 0) + 1);
  const reasonSummary = [...counts].map(([reason, n]) => `${reason} (${n})`).join(", ");
  const summary = count === 0
    ? `No repeated purchase-denial pattern in the last ${WINDOW_SECONDS / 60} minutes.`
    : `${count} blocked purchase attempt(s) in the last ${WINDOW_SECONDS / 60} minutes: ${reasonSummary}.`;

  return {
    outcome, rule: count >= HOLD_AT ? "repeat_purchase_denials" : null,
    window_seconds: WINDOW_SECONDS, signal_count: count, signals, summary,
  };
}
