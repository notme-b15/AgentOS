import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { getDefaultEnvironment, StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { cfg, REPO_ROOT } from "./config";

/** Gemini's function-calling schema dialect rejects some JSON-Schema keywords. */
const STRIP = new Set(["$schema", "additionalProperties", "default"]);
const clean = (s: unknown): unknown =>
  Array.isArray(s) ? s.map(clean)
  : s && typeof s === "object"
    ? Object.fromEntries(Object.entries(s).filter(([k]) => !STRIP.has(k)).map(([k, v]) => [k, clean(v)]))
  : s;

/**
 * Starts the AgentOS MCP server as a child process and connects to it.
 * The child gets ONLY the passport and the gateway URL, nothing else from our environment.
 */
export async function connectMcp(passport: string) {
  const transport = new StdioClientTransport({
    command: process.execPath, // the same node that is running us (works on Windows too)
    args: ["--import", "tsx", path.join(REPO_ROOT, "apps/mcp-server/src/index.ts")],
    cwd: REPO_ROOT,            // so `--import tsx` resolves from the repo's node_modules
    env: { ...getDefaultEnvironment(), AGENT_PASSPORT: passport, API_URL: cfg.apiUrl },
    stderr: "inherit",
  });
  const client = new Client({ name: "agentos-demo-agent", version: "1.0.0" });
  await client.connect(transport);

  const { tools } = await client.listTools();
  const declarations = tools.map((t) => ({
    name: t.name,
    description: t.description ?? "",
    parametersJsonSchema: clean(t.inputSchema),
  }));
  return { client, tools, declarations, close: () => client.close() };
}
