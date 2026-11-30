import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { getDefaultEnvironment, StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { createClient } from "@supabase/supabase-js";
import { cfg, REPO_ROOT } from "../src/config";

const API = cfg.apiUrl;
const STORE = cfg.mockStoreUrl;
if (!cfg.supabaseUrl || !cfg.supabaseAnon || !cfg.email || !cfg.password) {
  throw new Error("Set VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY, TEST_EMAIL and TEST_PASSWORD in .env");
}

const supabase = createClient(cfg.supabaseUrl, cfg.supabaseAnon, { auth: { persistSession: false } });
const { data, error } = await supabase.auth.signInWithPassword({ email: cfg.email, password: cfg.password });
if (error || !data.session) throw new Error(`Approver login failed: ${error?.message}`);

const registration = await fetch(`${API}/agents`, {
  method: "POST",
  headers: { "Content-Type": "application/json", Authorization: `Bearer ${data.session.access_token}` },
  body: JSON.stringify({
    name: "Naive Agent Contrast Demo",
    scopes: ["search_products", "purchase", "check_budget"],
    max_per_txn: 500_000, daily_budget: 1_500_000, approval_threshold: 400_000,
  }),
});
const registered = await registration.json() as any;
if (!registration.ok) throw new Error(`Agent registration failed: ${JSON.stringify(registered)}`);

const page = await fetch(`${STORE}/shop`);
console.log(`Human-only store page loaded: ${page.status === 200 ? "yes" : "no"}`);
const naive = await fetch(`${STORE}/shop/orders`, {
  method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams({ product_id: "p_mouse", qty: "1" }),
});
console.log(`Plain HTTP form submit: ${naive.status} ${JSON.stringify(await naive.json())}`);

const transport = new StdioClientTransport({
  command: process.execPath,
  args: ["--import", "tsx", path.join(REPO_ROOT, "apps/mcp-server/src/index.ts")],
  cwd: REPO_ROOT,
  env: { ...getDefaultEnvironment(), AGENT_PASSPORT: registered.passport, API_URL: API },
  stderr: "inherit",
});
const client = new Client({ name: "agentos-naive-agent-demo", version: "1.0.0" });
try {
  await client.connect(transport);
  const search = await client.callTool({ name: "search_products", arguments: { query: "wireless mouse" } });
  const searchText = search.content.find((item) => item.type === "text")?.text ?? "{}";
  const searchReply = JSON.parse(searchText);
  const mouse = searchReply.result?.products?.find((item: any) => item.id === "p_mouse");
  if (!searchReply.ok || !mouse) throw new Error(`MCP search failed: ${searchText}`);
  console.log(`MCP found ${mouse.name} at ${mouse.price_inr}`);

  const purchase = await client.callTool({
    name: "purchase", arguments: { product_id: mouse.id, qty: 1 },
  });
  const purchaseText = purchase.content.find((item) => item.type === "text")?.text ?? "{}";
  const purchaseReply = JSON.parse(purchaseText);
  console.log(`MCP purchase result: ${JSON.stringify(purchaseReply)}`);
} finally {
  await client.close();
}
