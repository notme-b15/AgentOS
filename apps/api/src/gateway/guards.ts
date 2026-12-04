import { supabase } from "../supabase";
import { audit } from "../modules/audit/service";
import { revokeAgent } from "../modules/agents/service";

const WINDOW_SECONDS = 60;

async function recentCount(agentId: string, decision: string | null, seconds: number) {
  let query = supabase.from("audit_log").select("id", { count: "exact", head: true })
    .eq("agent_id", agentId)
    .neq("action", "alert")
    .neq("action", "firewall_alert")
    .gte("created_at", new Date(Date.now() - seconds * 1000).toISOString());
  if (decision) query = query.eq("decision", decision);
  const { count, error } = await query;
  if (error) throw new Error(`recent audit count failed: ${error.message}`);
  return count ?? 0;
}

export async function checkRateLimit(agentId: string) {
  const count = await recentCount(agentId, null, WINDOW_SECONDS);
  return count >= 30;
}

/** Add one deduplicated alert after repeated denials; revoke after five in the window. */
export async function recordDenialSignals(agentId: string) {
  const blocked = await recentCount(agentId, "blocked", WINDOW_SECONDS);
  if (blocked >= 3) {
    const { count, error } = await supabase.from("audit_log")
      .select("id", { count: "exact", head: true })
      .eq("agent_id", agentId).eq("action", "alert").eq("reason", "repeated_denials")
      .gte("created_at", new Date(Date.now() - 10 * 60 * 1000).toISOString());
    if (error) throw new Error(`recent alert lookup failed: ${error.message}`);
    if (!count) {
      await audit({
        agentId, action: "alert", decision: "blocked", reason: "repeated_denials",
        payload: { blocked_count: blocked, window_seconds: WINDOW_SECONDS },
      });
    }
  }
  if (blocked >= 5) {
    const { data: agent, error } = await supabase.from("agents").select("organization_id").eq("id", agentId).maybeSingle();
    if (error || !agent) throw new Error(`agent workspace lookup failed: ${error?.message ?? "agent missing"}`);
    await revokeAgent(agentId, agent.organization_id, "system");
  }
}
