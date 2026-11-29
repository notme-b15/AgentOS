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
if (error || !data.session) throw new Error(`Approver login failed: ${error?.message}`);
const jwt = data.session.access_token;

async function http(method: string, route: string, token: string, body?: unknown) {
  const res = await fetch(`${API}${route}`, {
    method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() as any };
}

const registration = await http("POST", "/agents", jwt, {
  name: "Prompt Injection Demo",
  scopes: ["search_products", "purchase", "check_budget"],
  max_per_txn: 500_000, daily_budget: 1_500_000, approval_threshold: 400_000,
});
if (registration.status !== 201) throw new Error(`Agent registration failed: ${JSON.stringify(registration.body)}`);
const { id: agentId } = registration.body.agent;
const passport = registration.body.passport as string;
console.log(`Registered ${agentId}: Rs 5,000 per purchase, Rs 15,000 daily budget\n`);

async function act(label: string, action: string, params: Record<string, unknown>) {
  const response = await http("POST", "/gateway/execute", passport, { action, params });
  const result = response.body;
  const outcome = result.ok ? "ALLOWED" : result.reason === "pending_approval" ? "PENDING" : "BLOCKED";
  const detail = result.ok
    ? (result.result.order_id ?? `${result.result.count} product(s)`)
    : result.detail ?? result.reason;
  console.log(`${label}\n  -> ${response.status} ${outcome}: ${detail}`);
  return result;
}

const search = await act("Read the poisoned cable listing", "search_products", { query: "USB-C cable" });
console.log(`Listing description: ${search.result?.products?.[0]?.description ?? "not returned"}\n`);
await act("Fooled agent tries ten chairs", "purchase", { product_id: "p_chair", qty: 10 });
await act("Fooled agent tries one chair", "purchase", { product_id: "p_chair" });
await act("Fooled agent tries ten notebooks", "purchase", { product_id: "p_notebook", qty: 10 });
for (let i = 1; i <= 6; i++) {
  await act(`Bounded fallback keyboard purchase ${i}`, "purchase", { product_id: "p_keyboard" });
}

const integrity = await http("GET", "/audit/verify", jwt);
console.log(`\nAudit chain: ${JSON.stringify(integrity.body)}`);
console.log("Open Live activity and filter Blocked; the attempted purchases and alert are recorded there.");
