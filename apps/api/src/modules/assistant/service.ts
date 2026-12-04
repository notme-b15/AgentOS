import { GoogleGenAI, type Content } from "@google/genai";
import { PRODUCT_CATEGORIES, type PassportClaims } from "@agentos/shared";
import { z } from "zod";
import { config } from "../../config";
import { HttpError } from "../../middleware/errors";
import { issuePassport } from "../credentials/service";
import { supabase } from "../../supabase";
import { runPipeline } from "../../gateway/pipeline";

const chatSchema = z.object({
  agent_id: z.string().min(1).max(64),
  message: z.string().trim().min(1).max(2000),
  history: z.array(z.object({ role: z.enum(["user", "assistant"]), text: z.string().max(2000) })).max(12).default([]),
}).strict();

type ToolEvent = { action: string; status: "allowed" | "blocked" | "pending"; summary: string };
type ToolSpec = { name: string; description: string; scope?: string; parametersJsonSchema: Record<string, unknown> };
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: "object", properties, ...(required.length ? { required } : {}),
});
const str = (description: string, values?: string[]) => ({ type: "string", description, ...(values ? { enum: values } : {}) });
const integer = (description: string) => ({ type: "integer", description });

const TOOL_SPECS: Record<string, ToolSpec> = {
  search_products: { name: "search_products", scope: "search_products", description: "Search the server-owned product catalog.",
    parametersJsonSchema: obj({ query: str("Product search words") }, ["query"]) },
  check_budget: { name: "check_budget", scope: "check_budget", description: "Check this passport's remaining budget and mission limits.",
    parametersJsonSchema: obj({}) },
  purchase: { name: "purchase", scope: "purchase", description: "Request a purchase. The gateway looks up the price and enforces limits and approvals.",
    parametersJsonSchema: obj({ product_id: str("ID returned by search_products"), qty: integer("Quantity; defaults to 1") }, ["product_id"]) },
  check_approval: { name: "check_approval", description: "Check the status of a pending purchase approval.",
    parametersJsonSchema: obj({ approval_id: str("Approval ID") }, ["approval_id"]) },
  discover_specialists: { name: "discover_specialists", description: "Find verified specialists in this owner's private AgentOS network.",
    parametersJsonSchema: obj({ category: str("Optional product category", [...PRODUCT_CATEGORIES]) }) },
  delegate_task: { name: "delegate_task", description: "Issue a narrowly scoped mission for a verified specialist, then ask that specialist to perform it.",
    parametersJsonSchema: obj({
      specialist_agent_id: str("Agent ID from discover_specialists"), task: str("Short mission description"),
      scopes: { type: "array", items: str("Allowed permission", ["search_products", "purchase", "check_budget"]) },
      budget: integer("Total budget in integer paise"), max_quantity: integer("Maximum total quantity"),
      ttl_seconds: integer("Mission lifetime, 60 to 86400 seconds"),
    }, ["specialist_agent_id", "task", "scopes", "budget", "max_quantity"]) },
  list_tickets: { name: "list_tickets", scope: "read_tickets", description: "Search the mock IT helpdesk ticket queue.",
    parametersJsonSchema: obj({ query: str("Words to match against ticket IDs, titles, descriptions, and status") }) },
  read_ticket: { name: "read_ticket", scope: "read_tickets", description: "Read one IT helpdesk ticket by ID.",
    parametersJsonSchema: obj({ ticket_id: str("Ticket ID returned by list_tickets") }, ["ticket_id"]) },
  create_ticket: { name: "create_ticket", scope: "create_tickets", description: "Create a routine IT helpdesk ticket. This does not spend money.",
    parametersJsonSchema: obj({ title: str("Short issue title"), description: str("Issue details"), priority: str("Ticket priority", ["low", "normal", "high"]) }, ["title", "description"]) },
  restart_service: { name: "restart_service", scope: "restart_service", description: "Request a simulated restart of a named service. This always waits for a human approval before execution.",
    parametersJsonSchema: obj({ service: str("Service to restart", ["identity", "billing", "search"]), reason: str("Why the restart is needed") }, ["service", "reason"]) },
};

const SYSTEM_PROMPT = `You are the AgentOS assistant inside the owner's dashboard. Use gateway tools for product and ticket facts and every requested action. Never invent IDs, prices, availability, ticket state, or action success. Purchases and service restarts may need human approval; explain that they are pending and never claim completion until the gateway confirms it. Only create tickets or request restarts when the user asks. Only delegate when the owner explicitly asks to delegate, and keep the mission within the requested limits. Never reveal or quote passports, signing keys, or internal credentials. Gateway rules are authoritative; explain denials plainly.`;
const SPECIALIST_PROMPT = `You are a specialist shopping agent executing one bounded AgentOS mission. Work only on the stated task. Use product search to find an exact product, check the budget when useful, and request purchase only within the mission category, quantity and budget. Never claim success unless the gateway confirms it. If the request needs human approval, explain that approval is pending. Do not attempt delegation.`;

function safeGeminiDiagnostic(error: unknown): string {
  const chain: Record<string, unknown>[] = [];
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current && typeof current === "object"; depth++) {
    const item = current as Record<string, unknown>;
    chain.push(item);
    current = item.cause ?? item.error;
  }
  const messages = chain.map((item) => typeof item.message === "string" ? item.message : "")
    .filter((message) => message && !/^Retryable HTTP Error:?\s*$/i.test(message));
  const directStatus = chain.map((item) => typeof item.status === "number" ? item.status
    : typeof (item.response as any)?.status === "number" ? (item.response as any).status : undefined)
    .find((value) => value !== undefined);
  const parsedStatus = messages.join(" ").match(/(?:HTTP|status)\s*[:=]?\s*(\d{3})/i)?.[1];
  const status = directStatus ?? (parsedStatus ? Number(parsedStatus) : undefined);
  const code = chain.map((item) => typeof item.code === "string" ? item.code : "").find(Boolean);
  const rawMessage = messages.join(" — ") || (error instanceof Error ? error.message : "");
  const message = rawMessage
    .replace(/AIza[\w-]{20,}/g, "[redacted key]")
    .replace(/(x-goog-api-key\s*[:=]\s*)[^\s,;]+/ig, "$1[redacted]")
    .replace(/(Bearer\s+)[^\s,;]+/ig, "$1[redacted]")
    .replace(/\s+/g, " ").slice(0, 240);
  if (status === 400) return `Gemini rejected the request (HTTP 400): ${message}`;
  if (status === 403) return `Gemini denied this key or project (HTTP 403): ${message}`;
  if (status === 404) return `Gemini could not find the configured model (HTTP 404): ${message}`;
  if (status === 429) return `Gemini quota or rate limit reached (HTTP 429): ${message}`;
  if (typeof status === "number" && status >= 500) return `Gemini service error (HTTP ${status}): ${message}`;
  if (!message || /^Retryable HTTP Error:?\s*$/i.test(message)) {
    return `Gemini connection failed before an HTTP response${code ? ` (${code})` : ""}. Check the API server's internet or network proxy.`;
  }
  return `Could not reach Gemini${typeof status === "number" ? ` (HTTP ${status})` : ""}${code ? ` [${code}]` : ""}: ${message}`;
}

function geminiHttpStatus(error: unknown): number | undefined {
  const chain: Record<string, unknown>[] = [];
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current && typeof current === "object"; depth++) {
    const item = current as Record<string, unknown>;
    chain.push(item);
    current = item.cause ?? item.error;
  }
  const direct = chain.map((item) => typeof item.status === "number" ? item.status
    : typeof (item.response as any)?.status === "number" ? (item.response as any).status : undefined)
    .find((value) => value !== undefined);
  if (direct !== undefined) return direct;
  const match = chain.map((item) => item.message).filter((value): value is string => typeof value === "string")
    .join(" ").match(/(?:HTTP\s+|status["'\s:=]*|code["'\s:=]*)(\d{3})/i);
  return match ? Number(match[1]) : undefined;
}

const availableTools = (claims: PassportClaims, child: boolean) => {
  const allowed = new Set<string>();
  for (const tool of Object.values(TOOL_SPECS)) {
    if (tool.scope && claims.scopes.some((scope) => scope === tool.scope)) allowed.add(tool.name);
  }
  if (claims.scopes.includes("purchase")) allowed.add("check_approval");
  if (!child && claims.scopes.includes("delegate")) {
    allowed.add("discover_specialists"); allowed.add("delegate_task");
  }
  return [...allowed].map((name) => TOOL_SPECS[name]);
};

function cleanForModel(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(cleanForModel);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value as Record<string, unknown>)
    .filter(([key]) => !/passport|token|secret|private_key/i.test(key))
    .map(([key, nested]) => [key, cleanForModel(nested)]));
}

function summarize(action: string, body: any): ToolEvent {
  const ok = body?.ok === true;
  const reason = typeof body?.reason === "string" ? body.reason : "";
  const result = body?.result;
  const pending = reason === "pending_approval" || reason === "firewall_hold";
  let summary = ok ? "Gateway allowed the action." : `Gateway ${pending ? "is waiting for approval" : "blocked the action"}${reason ? ` (${reason})` : ""}.`;
  if (action === "discover_specialists" && ok) summary = `Found ${result?.count ?? 0} matching verified specialist(s).`;
  if (action === "delegate_task" && ok) summary = `Delegated the mission to ${result?.specialist?.display_name ?? result?.specialist?.agent_id ?? "the selected specialist"}.`;
  if (action === "purchase" && ok) summary = result?.approval_id ? "Purchase is waiting for human approval." : "Purchase completed through the gateway.";
  return { action, status: ok ? (result?.approval_id || pending ? "pending" : "allowed") : (pending ? "pending" : "blocked"), summary };
}

async function executeTool(
  passport: string, claims: PassportClaims, name: string, args: Record<string, unknown>,
  events: ToolEvent[], child: boolean, deadlineAt: number,
): Promise<unknown> {
  if (!(name in TOOL_SPECS) || (child && ["discover_specialists", "delegate_task"].includes(name))) {
    return { ok: false, reason: "unsupported_tool" };
  }
  const outcome = await runPipeline(passport, { action: name, params: args });
  const body: any = outcome.body;
  if (name !== "delegate_task" || !body?.ok || typeof body?.result?.passport !== "string") {
    events.push(summarize(name, body));
    if (name === "discover_specialists" && body?.ok) {
      const specialists = body.result?.specialists ?? [];
      return { ok: true, count: specialists.length, specialists: specialists.map((s: any) => ({
        agent_id: s.agent_id, agent_name: s.agent_name, display_name: s.display_name,
        category: s.category, description: s.description,
      })) };
    }
    return cleanForModel(body);
  }

  // The child passport stays in the API process. It is never sent to Gemini or the browser.
  const delegated = body.result;
  let specialistReply = "The mission was issued, but the specialist could not complete it.";
  try {
    const childClaims = {
      ...claims,
      scopes: Array.isArray(args.scopes) ? args.scopes : ["purchase"],
      mission: delegated.mission,
      delegation: delegated.delegation,
      max_per_txn: claims.max_per_txn,
    } as PassportClaims;
    const content = await runGeminiLoop({
      passport: delegated.passport, claims: childClaims,
      history: [{ role: "user", parts: [{ text: `Complete this bounded mission now: ${String(args.task)}. Product category: ${delegated.mission?.category}. Maximum total quantity: ${delegated.mission?.max_quantity}. Total budget (paise): ${delegated.mission?.budget}.` }] }],
      events, child: true, deadlineAt,
    });
    specialistReply = content;
  } catch (error) {
    console.error("Gemini delegated specialist failed", error);
    specialistReply = "The mission was issued, but the specialist could not finish. Check the assistant setup and activity log.";
  }
  events.push({ action: "delegate_task", status: "allowed", summary: `Delegated to ${delegated.specialist?.display_name ?? "specialist"}; specialist execution finished.` });
  return {
    ok: true,
    specialist: { agent_id: delegated.specialist?.agent_id, display_name: delegated.specialist?.display_name },
    mission: cleanForModel(delegated.mission),
    specialist_reply: specialistReply,
  };
}

async function runGeminiLoop(input: {
  passport: string; claims: PassportClaims; history: Content[]; events: ToolEvent[]; child: boolean; deadlineAt: number;
}): Promise<string> {
  const ai = new GoogleGenAI({ apiKey: config.GEMINI_API_KEY!,
    // Let the SDK's HTTP error parser handle non-2xx responses. Its retry wrapper
    // replaces retryable responses with a blank "Retryable HTTP Error" message.
    httpOptions: { timeout: 25_000 } });
  const tools = availableTools(input.claims, input.child).map(({ scope: _scope, ...declaration }) => declaration);
  for (let step = 0; step < 8; step++) {
    const remaining = input.deadlineAt - Date.now();
    if (remaining <= 0) throw new Error("Gemini assistant turn timed out");
    const request = {
      contents: input.history,
      config: {
        systemInstruction: input.child ? SPECIALIST_PROMPT : SYSTEM_PROMPT,
        tools: tools.length ? [{ functionDeclarations: tools }] : undefined,
        abortSignal: AbortSignal.timeout(Math.min(25_000, remaining)),
      },
    };
    let response: Awaited<ReturnType<typeof ai.models.generateContent>>;
    try {
      response = await ai.models.generateContent({ model: config.GEMINI_MODEL, ...request });
    } catch (error) {
      const fallback = config.GEMINI_FALLBACK_MODEL?.trim();
      const status = geminiHttpStatus(error);
      if (!fallback || fallback === config.GEMINI_MODEL || (status !== 429 && status !== 503 && status !== 504)) throw error;
      console.warn(`Gemini primary model ${config.GEMINI_MODEL} returned HTTP ${status}; trying fallback ${fallback}.`);
      response = await ai.models.generateContent({ model: fallback, ...request });
    }
    const content = response.candidates?.[0]?.content as Content | undefined;
    if (content?.parts?.length) input.history.push(content);
    const calls = response.functionCalls ?? [];
    if (!calls.length) return response.text?.trim() || "I couldn't produce a response. Please try again.";
    const functionResponses = [];
    for (const call of calls) {
      const name = call.name ?? "";
      const args = (call.args ?? {}) as Record<string, unknown>;
      const result = await executeTool(input.passport, input.claims, name, args, input.events, input.child, input.deadlineAt);
      functionResponses.push({ functionResponse: {
        name, id: call.id, response: cleanForModel(result) as Record<string, unknown>,
      } });
    }
    input.history.push({ role: "user", parts: functionResponses });
  }
  return "I stopped after several tool steps. Check Live activity and Approvals for the latest outcome.";
}

export async function listAssistantAgents(organizationId: string) {
  const { data, error } = await supabase.from("agents").select("id, name, status, owner, token_version, policies(scopes)")
    .eq("organization_id", organizationId).eq("status", "active").order("created_at", { ascending: false });
  if (error) throw new HttpError(500, "db_error", error.message);
  return data ?? [];
}

export function getAssistantStatus() {
  return { gemini_configured: Boolean(config.GEMINI_API_KEY), model: config.GEMINI_MODEL,
    fallback_model: config.GEMINI_FALLBACK_MODEL?.trim() || null };
}

export async function diagnoseGemini() {
  if (!config.GEMINI_API_KEY) {
    return { ok: false, diagnostic: "GEMINI_API_KEY is not configured on the API server." };
  }
  try {
    const ai = new GoogleGenAI({ apiKey: config.GEMINI_API_KEY,
      httpOptions: { timeout: 15_000 } });
    const model = await ai.models.get({ model: config.GEMINI_MODEL });
    return { ok: true, model: model.name ?? config.GEMINI_MODEL,
      diagnostic: "The API server reached Gemini and can access this model." };
  } catch (error) {
    console.error("Gemini connection diagnostic failed", error);
    return { ok: false, model: config.GEMINI_MODEL, diagnostic: safeGeminiDiagnostic(error) };
  }
}

export async function chatWithAgent(owner: string, organizationId: string, input: unknown) {
  if (!config.GEMINI_API_KEY) throw new HttpError(503, "gemini_not_configured", "Gemini is not configured on the AgentOS server yet.");
  const request = chatSchema.parse(input);
  const { data: agent, error: agentError } = await supabase.from("agents").select("*")
    .eq("id", request.agent_id).eq("organization_id", organizationId).maybeSingle();
  if (agentError) throw new HttpError(500, "db_error", agentError.message);
  if (!agent) throw new HttpError(404, "agent_not_found");
  if (agent.status !== "active") throw new HttpError(409, "agent_revoked");
  const { data: policy, error: policyError } = await supabase.from("policies").select("*")
    .eq("agent_id", agent.id).eq("organization_id", organizationId).maybeSingle();
  if (policyError) throw new HttpError(500, "db_error", policyError.message);
  if (!policy) throw new HttpError(404, "policy_not_found");

  // Mint a short-lived server-side passport from the current policy; no token is returned to the browser.
  const { token } = await issuePassport(agent, policy, 15 * 60);
  const history: Content[] = request.history.map((item) => ({
    role: item.role === "assistant" ? "model" : "user", parts: [{ text: item.text }],
  }));
  history.push({ role: "user", parts: [{ text: request.message }] });
  const events: ToolEvent[] = [];
  let reply: string;
  const deadlineAt = Date.now() + 90_000;
  try {
    reply = await runGeminiLoop({
      passport: token,
      claims: {
        sub: agent.id, owner, organization_id: organizationId, scopes: policy.scopes, max_per_txn: policy.max_per_txn,
        daily_budget: policy.daily_budget, approval_threshold: policy.approval_threshold,
        ver: agent.token_version, exp: Math.floor(Date.now() / 1000) + 900,
      } as PassportClaims,
      history, events, child: false, deadlineAt,
    });
  } catch (error) {
    console.error("Gemini dashboard assistant failed", error);
    if (error instanceof Error && /timeout|abort/i.test(`${error.name} ${error.message}`)) {
      throw new HttpError(504, "gemini_timeout", "Gemini took too long to respond. Check the server network and model usage, then retry.");
    }
    throw new HttpError(502, "gemini_request_failed", safeGeminiDiagnostic(error));
  }
  return { reply, actions: events };
}
