import express from "express";
import cors from "cors";
import { config } from "./config";
import { supabase } from "./supabase";
import { asyncHandler, errorHandler } from "./middleware/errors";
import { agentsRouter } from "./modules/agents/routes";
import { gatewayRouter } from "./gateway/routes";
import { auditRouter } from "./modules/audit/routes";
import { transactionsRouter } from "./modules/ledger/routes";
import { approvalsRouter } from "./modules/approvals/routes";
import { requireHuman } from "./middleware/humanAuth";
import { passportsRouter } from "./modules/credentials/routes";
import { incidentsRouter } from "./modules/incidents/routes";
import { networkRouter } from "./modules/network/routes";
import { a2aRouter } from "./modules/a2a/routes";
import { assistantRouter } from "./modules/assistant/routes";

const app = express();
app.use(cors({ origin: config.DASHBOARD_ORIGIN }));
app.use(express.json());

// Process is alive
app.get("/health", (_req, res) => {
  res.json({ ok: true, service: "agentos-api" });
});

// Database + SQL functions reachable (remove or protect before the demo)
app.get("/health/db", requireHuman, asyncHandler(async (_req, res) => {
  const agents = await supabase.from("agents").select("id", { count: "exact" }).limit(1);
  if (agents.error) {
    return res.status(500).json({
      ok: false, step: "agents table",
      http_status: agents.status,
      error: agents.error.message,
      code: agents.error.code,
      details: agents.error.details,
      hint: "Did you run db/001_core_tables.sql and the grant block?",
    });
  }
  const chain = await supabase.rpc("verify_audit_chain");
  if (chain.error) {
    return res.status(500).json({
      ok: false, step: "verify_audit_chain()",
      error: chain.error.message,
      hint: "Did you run db/002 to db/004 in order?",
    });
  }
  res.json({ ok: true, agents: agents.count, audit_chain: chain.data });
}));

app.use("/agents", agentsRouter);       // human-facing (Supabase Auth JWT)
app.use("/passports", passportsRouter); // human-only passport diagnostic
app.use("/gateway", gatewayRouter);     // agent-facing: the one enforcement point
app.use("/audit", auditRouter);         // human-facing: log + integrity check
app.use("/incidents", incidentsRouter); // human-facing incident reconstruction + optional AI hypotheses
app.use("/network", networkRouter);     // human-facing private specialist registry
app.use("/assistant", assistantRouter); // signed-in Gemini assistant; server-held passports
app.use(a2aRouter);                     // public A2A card + passport-authenticated JSON-RPC
app.use("/transactions", transactionsRouter);
app.use("/approvals", approvalsRouter);

app.use(errorHandler);

app.listen(config.API_PORT, () => {
  console.log(`AgentOS API listening on http://localhost:${config.API_PORT}`);
});
