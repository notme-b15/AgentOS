import { randomUUID } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { config } from "../../config";
import type { ActionEnvelope } from "@agentos/shared";
import { runPipeline } from "../../gateway/pipeline";
import { authenticatePassport } from "../credentials/service";

export const a2aRouter = Router();
const EXTENSION = "https://agentos.dev/extensions/gateway-action/v1";
const rpcSchema = z.object({
  jsonrpc: z.literal("2.0"),
  id: z.union([z.string(), z.number()]).nullable(),
  method: z.string(),
  params: z.record(z.unknown()).optional(),
});

a2aRouter.get("/.well-known/agent-card.json", (_req, res) => {
  res.json({
    protocolVersion: "0.3.0",
    name: "AgentOS Gateway",
    description: "Passport-enforced agent actions, including bounded delegated missions.",
    url: `${config.API_PUBLIC_URL}/a2a`,
    preferredTransport: "JSONRPC",
    version: "0.1.0",
    capabilities: { streaming: false, pushNotifications: false, stateTransitionHistory: false,
      extensions: [{ uri: EXTENSION, description: "Submit an AgentOS gateway action in message.metadata.agentos; all actions require an AgentOS passport.", required: true }] },
    securitySchemes: { agentosPassport: { type: "http", scheme: "bearer", bearerFormat: "JWT" } },
    security: [{ agentosPassport: [] }],
    defaultInputModes: ["application/json"],
    defaultOutputModes: ["application/json"],
    skills: [{ id: "bounded-gateway-action", name: "Bounded gateway action",
      description: "Run one scoped AgentOS action through its signed passport and policy gateway.",
      tags: ["trust", "delegation", "policy"], inputModes: ["application/json"], outputModes: ["application/json"],
      examples: ["Search the approved product catalog", "Purchase within the delegated mission limits"] }],
  });
});

a2aRouter.post("/a2a", async (req, res) => {
  const parsed = rpcSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid JSON-RPC request" } });
    return;
  }
  const rpc = parsed.data;
  if (rpc.method !== "message/send") {
    res.status(200).json({ jsonrpc: "2.0", id: rpc.id, error: { code: -32601, message: "Method not found" } });
    return;
  }

  const token = /^Bearer\s+(.+)$/i.exec(req.headers.authorization ?? "")?.[1];
  if (!token) {
    res.setHeader("WWW-Authenticate", "Bearer");
    res.status(401).json({ jsonrpc: "2.0", id: rpc.id, error: { code: -32001, message: "AgentOS passport required" } });
    return;
  }
  const auth = await authenticatePassport(token);
  if (!auth.ok) {
    res.setHeader("WWW-Authenticate", "Bearer");
    res.status(auth.reason === "internal_error" ? 500 : 401).json({ jsonrpc: "2.0", id: rpc.id,
      error: { code: -32001, message: auth.reason } });
    return;
  }

  const params = rpc.params;
  const message = params && typeof params.message === "object" && params.message !== null
    ? params.message as Record<string, unknown> : undefined;
  const metadata = message?.metadata;
  const agentos = metadata && typeof metadata === "object" && !Array.isArray(metadata)
    ? (metadata as Record<string, unknown>).agentos : undefined;
  const request = agentos && typeof agentos === "object" && !Array.isArray(agentos)
    ? agentos as Record<string, unknown> : undefined;
  if (message?.role !== "user" || !Array.isArray(message.extensions) || !message.extensions.includes(EXTENSION)
    || !request || typeof request.action !== "string"
    || !request.params || typeof request.params !== "object" || Array.isArray(request.params)) {
    res.status(200).json({ jsonrpc: "2.0", id: rpc.id,
      error: { code: -32602, message: `message must declare extension ${EXTENSION} and include metadata.agentos.action and params` } });
    return;
  }

  const envelope: ActionEnvelope = { action: request.action, params: request.params as Record<string, unknown> };
  const outcome = await runPipeline(token, envelope);
  const responseMessage = {
    kind: "message", messageId: randomUUID(), role: "agent",
    contextId: typeof message.contextId === "string" ? message.contextId : randomUUID(),
    taskId: typeof message.taskId === "string" ? message.taskId : undefined,
    extensions: [EXTENSION],
    parts: [{ kind: "data", data: { agentos: outcome.body } }],
  };
  res.status(200).json({ jsonrpc: "2.0", id: rpc.id, result: responseMessage });
});
