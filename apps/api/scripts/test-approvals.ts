// Approval checks, in-process against your Supabase project + the running mock store.
// Start the stack first (npm run dev, or npm run dev:store). Run: npm run test:approvals
import { supabase } from "../src/supabase";
import { config } from "../src/config";
import { registerAgent, revokeAgent } from "../src/modules/agents/service";
import { decideApproval } from "../src/modules/approvals/service";
import { HttpError } from "../src/middleware/errors";
import { runPipeline, type Outcome } from "../src/gateway/pipeline";
import type { Human } from "../src/middleware/humanAuth";

let failed = 0;
const check = (name: string, ok: boolean, extra = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra ? `  (${extra})` : ""}`);
  if (!ok) failed++;
};
const call = (token: string, action: string, params: Record<string, unknown> = {}) =>
  runPipeline(token, { action, params });
const resultOf = (o: Outcome) => (o.body.ok ? (o.body.result as any) : null);
const reasonOf = (o: Outcome) => (o.body.ok ? "ok" : o.body.reason);

const OWNER = "test@agentos.local";
const ALL = ["search_products", "purchase", "check_budget"];
// Rs 5,000 per purchase, Rs 15,000 per day, approval above Rs 4,000
const SHOP = { scopes: ALL, max_per_txn: 500_000, daily_budget: 1_500_000, approval_threshold: 400_000 };
const HEADPHONES = 450_000; // above the Rs 4,000 threshold, so it always needs approval
const created: string[] = [];

async function newAgent(name: string) {
  const reg = await registerAgent(OWNER, { name, ...SHOP });
  created.push(reg.agent.id);
  return reg;
}

/** Ask for the headphones and return the pending approval id. */
async function requestHeadphones(passport: string) {
  const out = await call(passport, "purchase", { product_id: "p_headphones" });
  const id = (out.body as any).approval_id as string | undefined;
  if (out.status !== 202 || !id) throw new Error(`expected a pending approval, got ${out.status} ${reasonOf(out)}`);
  return id;
}

const getApproval = async (id: string) =>
  (await supabase.from("approvals").select("*").eq("id", id).single()).data as any;

const auditRows = async (agentId: string) =>
  ((await supabase.from("audit_log").select("action,decision,reason,payload").eq("agent_id", agentId)).data ?? []) as any[];

const spentOf = async (passport: string) =>
  resultOf(await call(passport, "check_budget"))?.spent_today_paise as number;

try {
  const health = await fetch(`${config.MOCK_STORE_URL}/health`, { signal: AbortSignal.timeout(3000) }).catch(() => null);
  if (!health?.ok) {
    console.error(`\nMock store not reachable at ${config.MOCK_STORE_URL}. Start it with: npm run dev:store\n`);
    process.exit(1);
  }

  // decided_by is a foreign key to auth.users, so we need the real approver's id.
  const testEmail = process.env.TEST_EMAIL;
  if (!testEmail) {
    console.error("\nSet TEST_EMAIL (the approver you created in Supabase Auth) in .env\n");
    process.exit(1);
  }
  const { data: userList, error: userError } = await supabase.auth.admin.listUsers({ page: 1, perPage: 200 });
  if (userError) throw new Error(`could not list auth users: ${userError.message}`);
  const user = userList.users.find((u) => u.email === testEmail);
  if (!user) {
    console.error(`\nNo Supabase Auth user with email ${testEmail}. Create the approver first (see README).\n`);
    process.exit(1);
  }
  const human: Human = { id: user.id, email: testEmail };

  console.log("\nApproval checks\n");

  // ---- 1. approving executes the held purchase ----
  const a = await newAgent("Approvals Test Approve");
  const idA = await requestHeadphones(a.passport);
  check("purchase above the threshold pauses with an approval id", !!idA);
  check("pending purchase has not spent any budget", (await spentOf(a.passport)) === 0);

  const approved = await decideApproval(idA, human, "approved");
  check("approving returns status approved with an order id",
    approved.status === "approved" && String(approved.result?.order_id).startsWith("ord_"), approved.result?.order_id);
  const rowA = await getApproval(idA);
  check("approval row stores the result and the approver",
    rowA.status === "approved" && rowA.decided_by === human.id && !!rowA.result?.order_id);
  check("budget meter moved by exactly the purchase amount", (await spentOf(a.passport)) === HEADPHONES);
  const { data: txA } = await supabase.from("transactions").select("amount,status").eq("agent_id", a.agent.id);
  check("ledger has one approved transaction for Rs 4,500",
    (txA ?? []).filter((t) => t.status === "approved").length === 1 && txA?.[0]?.amount === HEADPHONES);
  const auditA = await auditRows(a.agent.id);
  check("audit log has an allowed entry with reason approved_by_human",
    auditA.some((r) => r.decision === "allowed" && r.reason === "approved_by_human"));

  // ---- 2. check_approval for the owner, and for someone else ----
  const mine = await call(a.passport, "check_approval", { approval_id: idA });
  check("check_approval returns approved and the order to the owning agent",
    mine.status === 200 && resultOf(mine)?.status === "approved" && !!resultOf(mine)?.result?.order_id);
  const other = await newAgent("Approvals Test Other Agent");
  const theirs = await call(other.passport, "check_approval", { approval_id: idA });
  check("another agent's passport gets 'no such approval' (invalid_params)",
    theirs.status === 400 && reasonOf(theirs) === "invalid_params" && (theirs.body as any).detail === "no such approval");

  // ---- 3. denying spends nothing ----
  const d = await newAgent("Approvals Test Deny");
  const idD = await requestHeadphones(d.passport);
  const denied = await decideApproval(idD, human, "denied");
  check("denying returns status denied", denied.status === "denied");
  check("denied purchase spent nothing", (await spentOf(d.passport)) === 0);
  const { data: txD } = await supabase.from("transactions").select("id").eq("agent_id", d.agent.id);
  check("denied purchase created no transaction", (txD ?? []).length === 0);
  check("audit log has a blocked entry with reason approval_denied",
    (await auditRows(d.agent.id)).some((r) => r.decision === "blocked" && r.reason === "approval_denied"));
  const afterDeny = await call(d.passport, "check_approval", { approval_id: idD });
  check("check_approval reports denied to the agent", resultOf(afterDeny)?.status === "denied");

  // ---- 4. two simultaneous decisions: exactly one wins ----
  const c = await newAgent("Approvals Test Concurrent");
  const idC = await requestHeadphones(c.passport);
  const settled = await Promise.allSettled([
    decideApproval(idC, human, "approved"),
    decideApproval(idC, human, "approved"),
  ]);
  const wins = settled.filter((s) => s.status === "fulfilled").length;
  const conflicts = settled.filter(
    (s) => s.status === "rejected" && s.reason instanceof HttpError && s.reason.status === 409
  ).length;
  check("two simultaneous decisions: exactly one succeeds and the other gets 409", wins === 1 && conflicts === 1,
    `${wins} succeeded, ${conflicts} got 409`);
  const { data: txC } = await supabase.from("transactions").select("id,status").eq("agent_id", c.agent.id);
  check("the purchase executed exactly once", (txC ?? []).filter((t) => t.status === "approved").length === 1);
  const late = await decideApproval(idC, human, "denied").catch((e) => e);
  check("deciding an already-decided approval gives 409 not_pending",
    late instanceof HttpError && late.status === 409 && late.code === "not_pending");

  // ---- 5. agent revoked while the human was deciding ----
  // revokeAgent closes pending approvals, so to hit the re-check at approval time we flip
  // the status directly. This simulates a revoke that lands between the claim and the check.
  const r = await newAgent("Approvals Test Revoked Mid-flight");
  const idR = await requestHeadphones(r.passport);
  await supabase.from("agents").update({ status: "revoked" }).eq("id", r.agent.id);
  const revoked = await decideApproval(idR, human, "approved");
  check("approving for a revoked agent ends denied", revoked.status === "denied" && /revoked/i.test(revoked.note ?? ""));
  const { data: txR } = await supabase.from("transactions").select("id").eq("agent_id", r.agent.id);
  check("nothing was spent for the revoked agent", (txR ?? []).length === 0);
  check("audit log records agent_revoked",
    (await auditRows(r.agent.id)).some((x) => x.decision === "blocked" && x.reason === "agent_revoked"));

  // ---- 6. the daily budget no longer covers it at approval time ----
  const b = await newAgent("Approvals Test Budget Gone");
  const idB = await requestHeadphones(b.passport);
  let spentOk = true;
  for (let i = 0; i < 4; i++) {
    const buy = await call(b.passport, "purchase", { product_id: "p_keyboard" }); // Rs 3,000 each
    if (buy.status !== 200) spentOk = false;
  }
  check("setup: four Rs 3,000 purchases used Rs 12,000 of the budget", spentOk && (await spentOf(b.passport)) === 1_200_000);
  const noBudget = await decideApproval(idB, human, "approved");
  check("approval that no longer fits the daily budget ends denied",
    noBudget.status === "denied" && /budget/i.test(noBudget.note ?? ""), noBudget.note ?? "");
  check("audit log records exceeds_daily_budget",
    (await auditRows(b.agent.id)).some((x) => x.decision === "blocked" && x.reason === "exceeds_daily_budget"));
  check("budget did not move past the Rs 12,000 already spent", (await spentOf(b.passport)) === 1_200_000);

  // ---- 7. revoking an agent closes its pending approvals ----
  const k = await newAgent("Approvals Test Revoke Closes");
  const idK = await requestHeadphones(k.passport);
  await revokeAgent(k.agent.id, OWNER);
  const rowK = await getApproval(idK);
  check("revoking the agent closes its pending approval", rowK.status === "denied" && /revoked/i.test(rowK.note ?? ""));
  const tooLate = await decideApproval(idK, human, "approved").catch((e) => e);
  check("a closed approval can no longer be approved (409)",
    tooLate instanceof HttpError && tooLate.status === 409);
  const dead = await call(k.passport, "check_budget");
  check("revoked agent is rejected on its next call: agent_revoked (401)",
    dead.status === 401 && reasonOf(dead) === "agent_revoked");

  // ---- 8. the audit chain survived all of it ----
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

console.log(failed ? `\n${failed} check(s) FAILED\n` : "\nAll approval checks passed\n");
process.exit(failed ? 1 : 0);
