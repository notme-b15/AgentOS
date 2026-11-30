import type { Content, Part } from "@google/genai";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import type { Logger } from "./ui";

/** Just what we use from the Gemini SDK, so the loop can be tested with a stub. */
export interface ModelClient {
  models: { generateContent(args: any): Promise<any> };
}

export interface AgentDeps {
  ai: ModelClient;
  model: string;
  fallbackModel?: string;
  mcp: Client;
  system: string;
  declarations: unknown[];
  log: Logger;
}

const MAX_STEPS = 8;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function canUseFallback(e: any): boolean {
  const status = e?.status ?? e?.cause?.status;
  const message = String(e?.message ?? "");
  return status === 429 || status === 503 || /RESOURCE_EXHAUSTED|UNAVAILABLE|overloaded/i.test(message);
}

async function withRetry<T>(fn: () => Promise<T>, log: Logger): Promise<T> {
  // Keep interactive requests responsive. Quota-exhausted 429s will not be
  // repaired by a minute of retries; the caller reports the cause and next step.
  const waits = [2000, 5000];
  for (let i = 0; ; i++) {
    try { return await fn(); }
    catch (e: any) {
      const msg = String(e?.message ?? "");
      const code = String(e?.cause?.code ?? e?.code ?? "");
      const network = /fetch failed|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|UND_ERR|socket hang up/i.test(`${msg} ${code}`);
      const status = e?.status ?? e?.cause?.status;
      const busy = status === 429 || status === 503 || network ||
        /overloaded|RESOURCE_EXHAUSTED|UNAVAILABLE/i.test(msg);
      if (!busy || i >= waits.length) throw e;
      log.info(`Gemini is temporarily unavailable (HTTP ${status || "network"}); retry ${i + 1}/2 in ${waits[i] / 1000}s...`);
      await sleep(waits[i]);
    }
  }
}

async function callTool(deps: AgentDeps, name: string, args: Record<string, unknown>) {
  try {
    const result = await deps.mcp.callTool({ name, arguments: args });
    const text = (result.content as Array<{ type: string; text?: string }>).find((c) => c.type === "text")?.text ?? "";
    let parsed: Record<string, any>;
    try { parsed = JSON.parse(text); } catch { parsed = { ok: false, reason: "bad_tool_output", detail: text }; }
    deps.log.tool(name, args, parsed);
    return result.isError ? { error: parsed } : { output: parsed };
  } catch (e) {
    const parsed = { ok: false, reason: "tool_call_failed", detail: String(e) };
    deps.log.tool(name, args, parsed);
    return { error: parsed };
  }
}

/**
 * One user message in, one reply out. The model may call tools in between.
 * `history` is mutated so the conversation continues across turns.
 *
 * The model's own content is appended exactly as returned. Newer Gemini models attach
 * "thought signatures" to it that must be sent back unchanged for tool use to keep working.
 */
export async function runTurn(deps: AgentDeps, history: Content[], userText: string): Promise<string> {
  history.push({ role: "user", parts: [{ text: userText }] });
  let nudged = false;

  for (let step = 0; step < MAX_STEPS; step++) {
    const generate = (model: string) => deps.ai.models.generateContent({
      model,
      contents: history,
      config: {
        systemInstruction: deps.system,
        tools: [{ functionDeclarations: deps.declarations }],
      },
    });
    let res;
    try {
      res = await withRetry(() => generate(deps.model), deps.log);
    } catch (e) {
      if (!deps.fallbackModel || deps.fallbackModel === deps.model || !canUseFallback(e)) throw e;
      deps.log.info(`Primary model '${deps.model}' is unavailable; trying fallback '${deps.fallbackModel}'.`);
      res = await withRetry(() => generate(deps.fallbackModel!), deps.log);
    }

    const cand = res.candidates?.[0];
    const content = cand?.content as Content | undefined;
    // Only keep model turns that actually contain something
    if (content?.parts?.length) history.push(content);

    const calls = (res.functionCalls ?? []) as Array<{ name?: string; args?: Record<string, unknown>; id?: string }>;
    if (calls.length === 0) {
      if (res.text) return res.text;
      if (!nudged) {  // empty reply: ask once for a plain answer
        nudged = true;
        history.push({ role: "user", parts: [{ text: "Please reply with a short plain-language answer." }] });
        continue;
      }
      return `(no reply from the model; finishReason=${cand?.finishReason ?? "unknown"})`;
    }

    const parts: Part[] = [];
    for (const call of calls) {
      const response = await callTool(deps, call.name ?? "", call.args ?? {});
      parts.push({ functionResponse: { name: call.name, id: call.id, response } });
    }
    history.push({ role: "user", parts });
  }
  return "I stopped because I took too many steps without finishing. Please rephrase or try again.";
}
