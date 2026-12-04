import { z } from "zod";
import { config } from "../../config";
import { HttpError } from "../../middleware/errors";
import { registerConnector } from "./registry";
import type { AgentConnector, ParseResult } from "./contract";

const listSchema = z.object({ query: z.string().trim().max(100).default("") }).strict();
const readSchema = z.object({ ticket_id: z.string().trim().min(4).max(32) }).strict();
const createSchema = z.object({
  title: z.string().trim().min(5).max(120),
  description: z.string().trim().min(10).max(1000),
  priority: z.enum(["low", "normal", "high"]).default("normal"),
}).strict();
const restartSchema = z.object({
  service: z.enum(["identity", "billing", "search"]),
  reason: z.string().trim().min(10).max(300),
}).strict();
const parse = <T>(schema: z.ZodType<T>) => (input: unknown): ParseResult<T> => {
  const result = schema.safeParse(input);
  if (result.success) return { success: true, data: result.data };
  const issue = result.error.issues[0];
  return { success: false, detail: issue ? `${issue.path.join(".") || "request"}: ${issue.message}` : "invalid request" };
};

async function helpdeskFetch(path: string, organizationId: string, init?: RequestInit): Promise<Response> {
  const headers = new Headers(init?.headers);
  headers.set("Authorization", `Bearer ${config.MOCK_HELPDESK_TOKEN}`);
  headers.set("X-AgentOS-Organization-ID", organizationId);
  return fetch(`${config.MOCK_HELPDESK_URL}${path}`, { ...init, headers, signal: AbortSignal.timeout(5000) });
}

async function readJson(path: string, organizationId: string, init?: RequestInit): Promise<unknown> {
  const response = await helpdeskFetch(path, organizationId, init);
  if (response.status === 404) throw new HttpError(404, "unknown_ticket", "No ticket matched that ID");
  if (!response.ok) throw new Error(`mock helpdesk request failed: ${response.status}`);
  return response.json();
}

export const helpdeskConnector: AgentConnector = {
  id: "it-helpdesk",
  actions: [
    {
      name: "list_tickets", scope: "read_tickets", mode: "read", parse: parse(listSchema),
      execute: (params, context) => readJson(`/tickets?query=${encodeURIComponent(params.query)}`, context.organizationId),
      audit: (params, result: any) => ({ query: params.query, result_count: result.count }),
    },
    {
      name: "read_ticket", scope: "read_tickets", mode: "read", parse: parse(readSchema),
      execute: ({ ticket_id }, context) => readJson(`/tickets/${encodeURIComponent(ticket_id)}`, context.organizationId),
      audit: (params) => ({ ticket_id: params.ticket_id }),
    },
    {
      name: "create_ticket", scope: "create_tickets", mode: "write", parse: parse(createSchema),
      execute: (params, context) => readJson("/tickets", context.organizationId, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(params),
      }),
      audit: (params, result: any) => ({ ticket_id: result.id, title: params.title, priority: params.priority }),
    },
    {
      name: "restart_service", scope: "restart_service", mode: "approval", parse: parse(restartSchema),
      parseApproval(input) {
        if (!input || typeof input !== "object") return { success: false, detail: "approval parameters are invalid" };
        const params = input as Record<string, unknown>;
        return parse(restartSchema)({ service: params.service, reason: params.reason });
      },
      approvalParams: (params) => ({ ...params, request_summary: `Restart ${params.service} service` }),
      summary: ({ service }) => `Restart the ${service} service after human approval`,
      execute: (params, context) => readJson(`/services/${params.service}/restarts`, context.organizationId, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reason: params.reason }),
      }),
      audit: (params, result: any = undefined) => ({
        service: params.service, reason: params.reason,
        ...(result?.id ? { restart_id: result.id, outcome: result.status } : {}),
      }),
    },
  ],
};

registerConnector(helpdeskConnector);
