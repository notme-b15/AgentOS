import { config } from "../src/config";
import { runPipeline } from "../src/gateway/pipeline";
import { registerAgent, revokeAgent } from "../src/modules/agents/service";

async function assertReady() {
  const response = await fetch(`${config.API_PUBLIC_URL}/health/ready`, { signal: AbortSignal.timeout(8000) });
  const result = await response.json() as { ok?: boolean; checks?: Record<string, boolean> };
  if (!response.ok || result.ok !== true) {
    throw new Error(`readiness failed: ${JSON.stringify(result.checks ?? {})}`);
  }
  console.log("PASS API, database, audit chain, mock store, and mock helpdesk are ready");
}

async function main() {
  let smokeAgentId: string | undefined;
  try {
    await assertReady();
    const registered = await registerAgent("agentos-smoke@local.invalid", {
      name: `Setup smoke ${new Date().toISOString()}`,
      scopes: ["search_products", "read_tickets"],
      max_per_txn: 500_000,
      daily_budget: 1_000_000,
      approval_threshold: 400_000,
      ttl_seconds: 300,
    });
    smokeAgentId = registered.agent.id;

    const shopping = await runPipeline(registered.passport, {
      action: "search_products", params: { query: "keyboard" },
    });
    const products = (shopping.body as any)?.result?.products;
    if (shopping.status !== 200 || !Array.isArray(products) || !products.some((item: any) => item.id === "p_keyboard")) {
      throw new Error("shopping connector did not return the seeded keyboard");
    }
    console.log("PASS signed gateway search reaches the shopping connector");

    const helpdesk = await runPipeline(registered.passport, {
      action: "list_tickets", params: {},
    });
    const tickets = (helpdesk.body as any)?.result?.tickets;
    if (helpdesk.status !== 200 || !Array.isArray(tickets) || tickets.length === 0) {
      throw new Error("signed gateway request did not return demo helpdesk tickets");
    }
    console.log("PASS signed gateway request reaches the mock helpdesk connector");

    const denied = await runPipeline(registered.passport, {
      action: "create_ticket",
      params: { title: "Smoke check", description: "This must not be executed without the create_tickets scope." },
    });
    if (denied.status !== 403 || (denied.body as any)?.reason !== "action_not_permitted") {
      throw new Error("gateway did not block an action missing from the smoke passport scopes");
    }
    console.log("PASS gateway blocks an action missing from passport scopes");
    console.log("Smoke run creates one revoked smoke agent and append-only audit rows in Supabase.");
  } finally {
    if (smokeAgentId) await revokeAgent(smokeAgentId, "setup-smoke");
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
