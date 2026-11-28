// The demo story over HTTP. Start everything first (npm run dev), then: npm run try-gateway
// Needs in .env: VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY, TEST_EMAIL, TEST_PASSWORD
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { createClient } from "@supabase/supabase-js";

dotenv.config({ path: path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../.env") });
const API = process.env.API_URL ?? "http://localhost:4000";
const { VITE_SUPABASE_URL: url, VITE_SUPABASE_ANON_KEY: anon, TEST_EMAIL: email, TEST_PASSWORD: password } = process.env;
if (!url || !anon || !email || !password) {
  console.error("Set VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY, TEST_EMAIL and TEST_PASSWORD in .env");
  process.exit(1);
}
const sb = createClient(url, anon, { auth: { persistSession: false } });
const { data, error } = await sb.auth.signInWithPassword({ email, password });
if (error || !data.session) { console.error("Login failed:", error?.message); process.exit(1); }
const jwt = data.session.access_token;

const http = async (method: string, route: string, token: string, body?: unknown) => {
  const res = await fetch(`${API}${route}`, {
    method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: (await res.json().catch(() => null)) as any };
};

const reg = await http("POST", "/agents", jwt, {
  name: "Demo Shopping Agent",
  scopes: ["search_products", "purchase", "check_budget"],
  max_per_txn: 500_000, daily_budget: 1_500_000, approval_threshold: 400_000,
});
const agent = reg.json.agent.id as string;
const passport = reg.json.passport as string;
console.log(`Registered ${agent}: Rs 5,000 per purchase, Rs 15,000 per day, approval above Rs 4,000\n`);

const act = async (label: string, action: string, params: object = {}) => {
  const r = await http("POST", "/gateway/execute", passport, { action, params });
  const verdict = r.json.ok ? "ALLOWED" : r.json.reason === "pending_approval" ? "PENDING" : "BLOCKED";
  const note = r.json.ok
    ? (r.json.result.order_id ?? `${r.json.result.count ?? ""}${r.json.result.remaining_inr ?? ""}`)
    : r.json.detail;
  console.log(`${label}\n  -> ${r.status} ${verdict}  ${note}\n`);
};

await act("Search for a keyboard", "search_products", { query: "keyboard" });
await act("Buy the Rs 3,000 keyboard", "purchase", { product_id: "p_keyboard" });
await act("Buy the Rs 8,000 monitor", "purchase", { product_id: "p_monitor" });
await act("Buy the Rs 4,500 headphones", "purchase", { product_id: "p_headphones" });
await act("Try to set my own price", "purchase", { product_id: "p_notebook", amount: 1 });
await act("How much budget is left?", "check_budget");

const ver = await http("GET", "/audit/verify", jwt);
console.log(`Audit chain: ${JSON.stringify(ver.json)}`);
console.log(`Open Table Editor -> audit_log to see all of the above, newest last.`);
