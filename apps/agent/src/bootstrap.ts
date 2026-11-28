import { createClient } from "@supabase/supabase-js";
import { cfg } from "./config";

/**
 * DEMO CONVENIENCE ONLY. In real life the human owner issues a passport and hands it to the
 * agent out of band (set AGENT_PASSPORT). When none is set, we stand in for the owner:
 * log in as the approver, register a fresh demo agent, and use its passport. A fresh agent
 * means a fresh daily budget on every run. The agent code itself (agent.ts, mcp.ts) never
 * sees human credentials.
 */
export async function bootstrapDemoAgent() {
  const { supabaseUrl, supabaseAnon, email, password, apiUrl } = cfg;
  if (!supabaseUrl || !supabaseAnon || !email || !password) {
    throw new Error(
      "No AGENT_PASSPORT set. To auto-create a demo agent, set VITE_SUPABASE_URL, " +
      "VITE_SUPABASE_ANON_KEY, TEST_EMAIL and TEST_PASSWORD in .env."
    );
  }
  const sb = createClient(supabaseUrl, supabaseAnon, { auth: { persistSession: false } });
  const { data, error } = await sb.auth.signInWithPassword({ email, password });
  if (error || !data.session) throw new Error(`Owner login failed: ${error?.message}`);

  const policy = {
    scopes: ["search_products", "purchase", "check_budget"],
    max_per_txn: 500_000,        // Rs 5,000 per purchase
    daily_budget: 1_500_000,     // Rs 15,000 per day
    approval_threshold: 400_000, // human approval above Rs 4,000
  };
  const res = await fetch(`${apiUrl}/agents`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${data.session.access_token}` },
    body: JSON.stringify({ name: "Demo Shopping Agent", ...policy }),
  }).catch((e) => { throw new Error(`Cannot reach the AgentOS API at ${apiUrl} (is npm run dev running?) ${e}`); });
  const json: any = await res.json();
  if (!res.ok) throw new Error(`Agent registration failed: ${JSON.stringify(json)}`);
  return { passport: json.passport as string, agentId: json.agent.id as string, policy };
}
