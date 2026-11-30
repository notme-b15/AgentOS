// Gateway checks, in-process against your Supabase project + the running mock store.
// Start the mock store first (npm run dev, or npm run dev:store). Run: npm run test:gateway
import { supabase } from "../src/supabase";
import { config } from "../src/config";
import { registerAgent, revokeAgent } from "../src/modules/agents/service";
import { runPipeline, type Outcome } from "../src/gateway/pipeline";

let failed = 0;
const check = (name: string, ok: boolean, extra = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra ? `  (${extra})` : ""}`);
  if (!ok) failed++;
};
const call = (token: string, action: string, params: Record<string, unknown> = {}) =>
  runPipeline(token, { action, params });
const reasonOf = (o: Outcome) => (o.body.ok ? "ok" : o.body.reason);
const resultOf = (o: Outcome) => (o.body.ok ? (o.body.result as any) : null);

const OWNER = "test@agentos.local";
const ALL = ["search_products", "purchase", "check_budget"];
// Rs 5,000 per purchase, Rs 15,000 per day, approval above Rs 4,000
const SHOP = { scopes: ALL, max_per_txn: 500_000, daily_budget: 1_500_000, approval_threshold: 400_000 };
const created: string[] = [];

try {
  const health = await fetch(`${config.MOCK_STORE_URL}/health`, { signal: AbortSignal.timeout(3000) }).catch(() => null);
  if (!health?.ok) {
    console.error(`\nMock store not reachable at ${config.MOCK_STORE_URL}. Start it with: npm run dev:store\n`);
    process.exit(1);
  }
  console.log("\nGateway pipeline checks\n");

  const shop = await registerAgent(OWNER, { name: "Gateway Test Shopper", ...SHOP });
  created.push(shop.agent.id);
  const T = shop.passport;

  // ---- happy path ----
  const search = await call(T, "search_products", { query: "keyboard" });
  check("search_products returns the keyboard at Rs 3,000",
    search.status === 200 && resultOf(search).products.some((p: any) => p.id === "p_keyboard" && p.price_paise === 300_000));

  const b0 = await call(T, "check_budget");
  check("check_budget starts at 0 spent", resultOf(b0)?.spent_today_paise === 0 && resultOf(b0)?.remaining_paise === 1_500_000);

  const buy = await call(T, "purchase", { product_id: "p_keyboard" });
  check("Rs 3,000 purchase is APPROVED and an order is placed",
    buy.status === 200 && String(resultOf(buy)?.order_id).startsWith("ord_"), resultOf(buy)?.order_id);

  const b1 = await call(T, "check_budget");
  check("budget now shows Rs 3,000 spent", resultOf(b1)?.spent_today_paise === 300_000);

  // ---- denials ----
  const big = await call(T, "purchase", { product_id: "p_monitor" });
  check("Rs 8,000 purchase is BLOCKED: exceeds_per_txn_limit",
    big.status === 403 && reasonOf(big) === "exceeds_per_txn_limit", (big.body as any).detail);

  const pend = await call(T, "purchase", { product_id: "p_headphones" });
  const approvalId = (pend.body as any).approval_id as string | undefined;
  check("Rs 4,500 purchase needs approval: pending_approval (202)",
    pend.status === 202 && reasonOf(pend) === "pending_approval" && !!approvalId);
  if (approvalId) {
    const { data: ap } = await supabase.from("approvals").select("*").eq("id", approvalId).single();
    check("a pending approval row was created", ap?.status === "pending" && ap?.amount === 450_000);
  }
  const b2 = await call(T, "check_budget");
  check("pending purchase did NOT spend any budget", resultOf(b2)?.spent_today_paise === 300_000);

  const cheat = await call(T, "purchase", { product_id: "p_notebook", amount: 1 });
  check("agent-supplied price is rejected: invalid_params",
    cheat.status === 400 && reasonOf(cheat) === "invalid_params", (cheat.body as any).detail);

  const nope = await call(T, "purchase", { product_id: "p_does_not_exist" });
  check("unknown product: unknown_product", nope.status === 404 && reasonOf(nope) === "unknown_product");

  const wire = await call(T, "wire_money", { amount: 1 });
  check("action outside the scopes: action_not_permitted",
    wire.status === 403 && reasonOf(wire) === "action_not_permitted");

  const viewer = await registerAgent(OWNER, {
    name: "Gateway Test Viewer", scopes: ["check_budget"],
    max_per_txn: 100_000, daily_budget: 200_000, approval_threshold: 100_000,
  });
  created.push(viewer.agent.id);
  const noScope = await call(viewer.passport, "purchase", { product_id: "p_notebook" });
  check("agent without the purchase scope cannot buy",
    noScope.status === 403 && reasonOf(noScope) === "action_not_permitted");

  // ---- daily budget ----
  const daily = await registerAgent(OWNER, { name: "Gateway Daily Budget Shopper", ...SHOP });
  created.push(daily.agent.id);
  let allOk = true;
  for (let i = 0; i < 5; i++) {
    const r = await call(daily.passport, "purchase", { product_id: "p_keyboard" });
    if (r.status !== 200) allOk = false;
  }
  check("spending right up to the daily budget (Rs 15,000) is allowed", allOk);
  const over = await call(daily.passport, "purchase", { product_id: "p_keyboard" });
  check("one purchase past the daily budget is BLOCKED: exceeds_daily_budget",
    over.status === 403 && reasonOf(over) === "exceeds_daily_budget", (over.body as any).detail);
  const overHuman = await call(daily.passport, "purchase", { product_id: "p_headphones" });
  check("an unaffordable purchase is blocked instead of asking a human",
    reasonOf(overHuman) === "exceeds_daily_budget");

  // ---- concurrency ----
  const racer = await registerAgent(OWNER, {
    name: "Gateway Test Racer", scopes: ALL,
    max_per_txn: 500_000, daily_budget: 500_000, approval_threshold: 500_000,
  });
  created.push(racer.agent.id);
  const [r1, r2] = await Promise.all([
    call(racer.passport, "purchase", { product_id: "p_keyboard" }),
    call(racer.passport, "purchase", { product_id: "p_keyboard" }),
  ]);
  const wins = [r1, r2].filter((r) => r.status === 200).length;
  check("two simultaneous Rs 3,000 purchases against a Rs 5,000 budget: exactly one wins",
    wins === 1 && [r1, r2].some((r) => reasonOf(r) === "exceeds_daily_budget"), `${wins} succeeded`);

  // ---- bad tokens ----
  const junk = await call("not.a.jwt", "purchase", { product_id: "p_notebook" });
  check("garbage token: invalid_or_expired_token (401)",
    junk.status === 401 && reasonOf(junk) === "invalid_or_expired_token");
  const { data: last } = await supabase.from("audit_log").select("*").order("id", { ascending: false }).limit(1);
  check("the rejected token attempt is in the audit log with no agent attributed",
    last?.[0]?.agent_id === null && last?.[0]?.reason === "invalid_or_expired_token");

  const [h, p, s] = T.split(".");
  const claims = JSON.parse(Buffer.from(p, "base64url").toString());
  claims.max_per_txn = 9_999_999_900;
  const forged = [h, Buffer.from(JSON.stringify(claims)).toString("base64url"), s].join(".");
  const forgedRes = await call(forged, "purchase", { product_id: "p_monitor" });
  check("token with a raised limit is rejected", forgedRes.status === 401);

  // ---- ledger and audit consistency ----
  const { data: txs } = await supabase.from("transactions").select("amount,status").eq("agent_id", daily.agent.id);
  const approved = (txs ?? []).filter((t) => t.status === "approved");
  check("ledger: 5 approved transactions totalling Rs 15,000",
    approved.length === 5 && approved.reduce((n, t) => n + t.amount, 0) === 1_500_000);

  const { data: rows } = await supabase.from("audit_log")
    .select("action,decision,reason").eq("agent_id", shop.agent.id);
  const purchases = (rows ?? []).filter((r) => r.action === "purchase");
  const reasons = new Set(purchases.map((r) => r.reason));
  check("audit: allowed and pending purchase entries are recorded",
    purchases.filter((r) => r.decision === "allowed").length === 1 &&
    purchases.filter((r) => r.decision === "pending").length === 1);
  check("audit: every denial reason was recorded",
    ["exceeds_per_txn_limit", "invalid_params", "unknown_product"].every((x) => reasons.has(x)),
    [...reasons].join(", "));

  // The daily-budget denials above belong to the separate `daily` test agent,
  // not `shop`; verify that agent's audit records independently.
  const { data: dailyRows } = await supabase.from("audit_log")
    .select("action,reason").eq("agent_id", daily.agent.id);
  const dailyPurchaseReasons = new Set((dailyRows ?? [])
    .filter((r) => r.action === "purchase").map((r) => r.reason));
  check("audit: daily-budget denials are recorded for the daily-budget agent",
    dailyPurchaseReasons.has("exceeds_daily_budget"), [...dailyPurchaseReasons].join(", "));

  // ---- kill switch ----
  await revokeAgent(shop.agent.id, OWNER);
  const dead = await call(T, "purchase", { product_id: "p_notebook" });
  check("revoked agent is rejected on its very next call: agent_revoked (401)",
    dead.status === 401 && reasonOf(dead) === "agent_revoked");

  // ---- tamper evidence ----
  const { data: chain, error } = await supabase.rpc("verify_audit_chain");
  check("audit hash chain is valid after all of the above", !error && chain?.[0]?.valid === true, error?.message ?? "");
} catch (e) {
  failed++;
  console.error("\nUnexpected error:", e);
} finally {
  for (const id of created) {
    await supabase.from("approvals").delete().eq("agent_id", id);
    await supabase.from("transactions").delete().eq("agent_id", id);
    await supabase.from("agents").delete().eq("id", id);
  }
  console.log(
    "\nNote: test audit rows stay in the log (it is append-only). " +
    "Run db/reset.sql then db/seed.sql before your demo for a clean slate."
  );
}

console.log(failed ? `\n${failed} check(s) FAILED\n` : "\nAll gateway checks passed\n");
process.exit(failed ? 1 : 0);
