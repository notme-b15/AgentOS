/**
 * AgentOS MCP server: the agent-native interface.
 *
 * Exposes the shop as MCP tools instead of a web page to scrape. Every tool call is
 * forwarded to the AgentOS gateway with the agent's passport, so ALL enforcement
 * (scopes, limits, approvals, audit) happens server-side, not here.
 *
 * Security notes:
 *  - This process holds ONLY the passport and the gateway URL. It deliberately does not
 *    load the repo's .env (which contains the Supabase service-role key).
 *  - stdout is the MCP protocol channel. Log to stderr only.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { PRODUCT_CATEGORIES, type ActionEnvelope } from "@agentos/shared";

const API_URL = process.env.API_URL ?? "http://localhost:4000";
const PASSPORT = process.env.AGENT_PASSPORT;

if (!PASSPORT) {
  console.error("AGENT_PASSPORT is required (the signed passport issued to this agent).");
  process.exit(1);
}

interface GatewayReply { ok?: boolean; reason?: string; [k: string]: unknown }

async function gateway(envelope: ActionEnvelope): Promise<GatewayReply> {
  try {
    const res = await fetch(`${API_URL}/gateway/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${PASSPORT}` },
      body: JSON.stringify(envelope),
      signal: AbortSignal.timeout(15_000),
    });
    return (await res.json()) as GatewayReply;
  } catch (e) {
    return { ok: false, reason: "gateway_unreachable", detail: String(e) };
  }
}

// A denial is returned as structured data the model can read and explain.
// Only real failures are flagged isError; "pending_approval" is a normal outcome.
function toResult(reply: GatewayReply) {
  const failed = reply.ok !== true && reply.reason !== "pending_approval";
  return { content: [{ type: "text" as const, text: JSON.stringify(reply) }], isError: failed };
}

const server = new McpServer({ name: "agentos-shop", version: "1.0.0" });

server.registerTool(
  "search_products",
  {
    title: "Search products",
    description:
      "Search the store catalog. Returns products with id, name, description and price " +
      "(price_inr for reading, price_paise for exact). Use an empty query to list everything.",
    inputSchema: { query: z.string().max(100).describe("Search words, e.g. 'keyboard'. Empty lists all.") },
  },
  async ({ query }) => toResult(await gateway({ action: "search_products", params: { query } }))
);

server.registerTool(
  "check_budget",
  {
    title: "Check budget",
    description:
      "Show this agent's spending limits and what is left today: daily budget, spent so far, " +
      "remaining, the per-purchase limit, and the amount above which a human must approve.",
    inputSchema: {},
  },
  async () => toResult(await gateway({ action: "check_budget", params: {} }))
);

server.registerTool(
  "purchase",
  {
    title: "Purchase a product",
    description:
      "Buy a product by id. The price is looked up by the store; you cannot set or change it. " +
      "May be refused (limit, budget) or held for human approval. Read the result carefully.",
    inputSchema: {
      product_id: z.string().min(1).max(64).describe("Product id from search_products, e.g. 'p_keyboard'"),
      qty: z.number().int().min(1).max(10).default(1).describe("Quantity, 1 to 10. Defaults to 1."),
    },
  },
  async ({ product_id, qty }) => toResult(await gateway({ action: "purchase", params: { product_id, qty } }))
);

server.registerTool(
  "check_approval",
  {
    title: "Check purchase approval",
    description: "Check whether a purchase waiting for human approval was approved, denied, or is still processing.",
    inputSchema: {
      approval_id: z.string().uuid().describe("approval_id returned by a pending purchase"),
    },
  },
  async ({ approval_id }) => toResult(await gateway({ action: "check_approval", params: { approval_id } }))
);

server.registerTool(
  "discover_specialists",
  {
    title: "Discover private specialists",
    description: "Find active, owner-verified AgentOS specialists in this passport owner's private network. Requires delegate permission.",
    inputSchema: { category: z.enum(PRODUCT_CATEGORIES).optional().describe("Optional product category to filter by") },
  },
  async ({ category }) => toResult(await gateway({ action: "discover_specialists", params: category ? { category } : {} }))
);

server.registerTool(
  "delegate_task",
  {
    title: "Delegate a bounded task",
    description:
      "Issue a one-time scoped mission passport for a verified specialist. The gateway rejects any scope, budget, quantity, category or expiry that exceeds this passport. Money is integer paise. The returned passport is a secret bearer credential; share it only with the named specialist when the owner explicitly requested delegation.",
    inputSchema: {
      specialist_agent_id: z.string().min(1).describe("ID from discover_specialists"),
      task: z.string().min(3).max(160),
      scopes: z.array(z.enum(["search_products", "purchase", "check_budget"])).min(1),
      budget: z.number().int().positive().describe("Cumulative budget in integer paise"),
      max_quantity: z.number().int().min(1).max(100),
      ttl_seconds: z.number().int().min(60).max(86400).optional(),
    },
  },
  async (args) => toResult(await gateway({ action: "delegate_task", params: args }))
);

server.registerTool(
  "list_tickets",
  { title: "List IT tickets", description: "Search the mock IT-helpdesk queue. Requires read_tickets scope.",
    inputSchema: { query: z.string().max(100).optional().describe("Optional words to filter tickets") } },
  async ({ query }) => toResult(await gateway({ action: "list_tickets", params: query ? { query } : {} }))
);

server.registerTool(
  "read_ticket",
  { title: "Read an IT ticket", description: "Read one ticket returned by list_tickets. Requires read_tickets scope.",
    inputSchema: { ticket_id: z.string().min(4).max(32) } },
  async ({ ticket_id }) => toResult(await gateway({ action: "read_ticket", params: { ticket_id } }))
);

server.registerTool(
  "create_ticket",
  { title: "Create an IT ticket", description: "Create a routine mock helpdesk ticket. Requires create_tickets scope.",
    inputSchema: {
      title: z.string().min(5).max(120), description: z.string().min(10).max(1000),
      priority: z.enum(["low", "normal", "high"]).optional(),
    } },
  async (params) => toResult(await gateway({ action: "create_ticket", params }))
);

server.registerTool(
  "restart_service",
  { title: "Request service restart", description: "Request a simulated restart. AgentOS always waits for human approval. Requires restart_service scope.",
    inputSchema: {
      service: z.enum(["identity", "billing", "search"]),
      reason: z.string().min(10).max(300),
    } },
  async (params) => toResult(await gateway({ action: "restart_service", params }))
);

await server.connect(new StdioServerTransport());
console.error(`agentos-shop MCP server ready (gateway: ${API_URL})`);
