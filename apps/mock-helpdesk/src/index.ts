import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import express from "express";
import cors from "cors";

const here = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(here, "../../../.env") });
const PORT = Number(process.env.PORT ?? process.env.MOCK_HELPDESK_PORT ?? 4200);
const INTERNAL_TOKEN = process.env.MOCK_HELPDESK_TOKEN
  ?? createHash("sha256").update(process.env.PASSPORT_PRIVATE_KEY ?? "").update("agentos-mock-helpdesk").digest("hex");

interface Ticket {
  id: string;
  title: string;
  description: string;
  priority: "low" | "normal" | "high";
  status: "open" | "in_progress" | "resolved";
  created_at: string;
}

type Restart = { id: string; service: string; reason: string; status: string; created_at: string };
const ticketsByOrganization = new Map<string, Ticket[]>();
const restartsByOrganization = new Map<string, Restart[]>();
const ticketCounters = new Map<string, number>();
const restartCounters = new Map<string, number>();

function organizationId(req: express.Request) {
  return (req as express.Request & { organizationId?: string }).organizationId;
}
function ticketsFor(organization: string) {
  let rows = ticketsByOrganization.get(organization);
  if (!rows) {
    rows = [
      { id: "INC-1001", title: "VPN login fails", description: "Demo ticket: VPN login fails after password reset.", priority: "normal", status: "open", created_at: "2026-01-15T09:00:00.000Z" },
      { id: "INC-1002", title: "Laptop update request", description: "Demo ticket: request to schedule the standard laptop update.", priority: "low", status: "in_progress", created_at: "2026-01-15T09:15:00.000Z" },
    ];
    ticketsByOrganization.set(organization, rows);
    ticketCounters.set(organization, 1003);
    restartsByOrganization.set(organization, []);
    restartCounters.set(organization, 1);
  }
  return rows;
}

const app = express();
app.use(cors());
app.use(express.json({ limit: "16kb" }));
app.get("/health", (_req, res) => res.json({ ok: true, service: "mock-helpdesk" }));
app.use((req, res, next) => {
  if (req.headers.authorization !== `Bearer ${INTERNAL_TOKEN}`) {
    return res.status(401).json({ error: "internal_gateway_auth_required" });
  }
  const organization = req.header("x-agentos-organization-id");
  if (!organization || !/^[0-9a-f-]{36}$/i.test(organization)) {
    return res.status(400).json({ error: "organization_context_required" });
  }
  (req as express.Request & { organizationId?: string }).organizationId = organization;
  next();
});

app.get("/tickets", (req, res) => {
  const tickets = ticketsFor(organizationId(req)!);
  const query = String(req.query.query ?? "").trim().toLowerCase();
  const results = query
    ? tickets.filter((ticket) => `${ticket.id} ${ticket.title} ${ticket.description} ${ticket.status}`.toLowerCase().includes(query))
    : tickets;
  res.json({ count: results.length, tickets: results });
});

app.get("/tickets/:id", (req, res) => {
  const tickets = ticketsFor(organizationId(req)!);
  const ticket = tickets.find((item) => item.id.toLowerCase() === req.params.id.toLowerCase());
  if (!ticket) return res.status(404).json({ error: "ticket_not_found" });
  res.json(ticket);
});

app.post("/tickets", (req, res) => {
  const { title, description, priority } = req.body ?? {};
  if (typeof title !== "string" || typeof description !== "string"
    || !["low", "normal", "high"].includes(priority)) {
    return res.status(400).json({ error: "invalid_ticket" });
  }
  const organization = organizationId(req)!;
  const tickets = ticketsFor(organization);
  const nextNumber = ticketCounters.get(organization) ?? 1003;
  ticketCounters.set(organization, nextNumber + 1);
  const ticket: Ticket = {
    id: `INC-${nextNumber}`, title, description, priority,
    status: "open", created_at: new Date().toISOString(),
  };
  tickets.push(ticket);
  res.status(201).json(ticket);
});

app.post("/services/:service/restarts", (req, res) => {
  const service = String(req.params.service);
  if (!["identity", "billing", "search"].includes(service)) {
    return res.status(404).json({ error: "service_not_found" });
  }
  const organization = organizationId(req)!;
  ticketsFor(organization);
  const restarts = restartsByOrganization.get(organization)!;
  const nextNumber = restartCounters.get(organization) ?? 1;
  restartCounters.set(organization, nextNumber + 1);
  const reason = typeof req.body?.reason === "string" ? req.body.reason : "Approved by a human operator";
  const restart = {
    id: `RST-${nextNumber}`, service, reason,
    status: "simulated_restart_complete", created_at: new Date().toISOString(),
  };
  restarts.push(restart);
  res.status(201).json(restart);
});

app.get("/services/restarts", (req, res) => {
  ticketsFor(organizationId(req)!);
  res.json(restartsByOrganization.get(organizationId(req)!) ?? []);
});

app.listen(PORT, "0.0.0.0", () => console.log(`Mock IT helpdesk listening on port ${PORT}`));
