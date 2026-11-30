import readline from "node:readline/promises";
import { GoogleGenAI, type Content } from "@google/genai";
import { runTurn } from "./agent";
import { bootstrapDemoAgent } from "./bootstrap";
import { cfg } from "./config";
import { connectMcp } from "./mcp";
import { SYSTEM_PROMPT } from "./prompt";
import { bold, consoleLogger, cyan, dim } from "./ui";

async function main() {
  if (!cfg.geminiKey) {
    console.error("Missing GEMINI_API_KEY. Create one at https://aistudio.google.com/apikey and add it to .env");
    process.exit(1);
  }

  let passport = cfg.passport;
  let banner = "using the passport from AGENT_PASSPORT";
  if (!passport) {
    const demo = await bootstrapDemoAgent();
    passport = demo.passport;
    banner = `registered ${demo.agentId}: Rs 5,000 per purchase, Rs 15,000 per day, approval above Rs 4,000`;
  }

  const mcp = await connectMcp(passport);
  const ai = new GoogleGenAI({ apiKey: cfg.geminiKey });
  const deps = {
    ai, model: cfg.model, fallbackModel: cfg.fallbackModel, mcp: mcp.client, system: SYSTEM_PROMPT,
    declarations: mcp.declarations, log: consoleLogger,
  };
  const history: Content[] = [];

  console.log(bold("\nAgentOS shopping agent"));
  console.log(dim(`${banner}\nmodel: ${cfg.model}${cfg.fallbackModel ? `   fallback: ${cfg.fallbackModel}` : ""}   tools: ${mcp.tools.map((t) => t.name).join(", ")}\n`));

  const ask = async (text: string) => {
  const before = history.length;
  try {
    console.log(`\n${cyan("agent>")} ${await runTurn(deps, history, text)}\n`);
  } catch (e: any) {
    // If the very first call failed, drop the unanswered message so the next turn starts clean
    if (history.length === before + 1) history.length = before;
    const code = e?.cause?.code ?? e?.code ?? "";
    const status = e?.status ?? e?.cause?.status;
    const detail = String(e?.message ?? e);
    const networkFailure = /fetch failed|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|UND_ERR|socket hang up/i.test(`${detail} ${code}`);
    if (status === 429 || /RESOURCE_EXHAUSTED|quota/i.test(detail)) {
      console.error(`\nGemini rejected the request because this project/model may have reached its quota. ${detail}\nCheck the selected project and model limits at https://aistudio.google.com/rate-limit. If its quota is exhausted, wait for the reset or use a model enabled for your project.\n`);
    } else if (status === 503 || /overloaded|UNAVAILABLE/i.test(detail)) {
      console.error(`\nGemini remained unavailable after two short retries. Try again later, or use npm run try-gateway for the no-Gemini demo.\n${detail}\n`);
    } else if (networkFailure) {
      console.error(`\nNetwork error reaching Gemini (${code || "connection dropped"}). Check your internet or VPN and try again.\n`);
    } else {
      console.error(`\nModel call failed: ${e?.message ?? e}`);
      console.error(dim(`Check GEMINI_API_KEY, and that the model '${cfg.model}' exists (set GEMINI_MODEL to change it).\n`));
    }
  }
};

  const oneShot = process.argv.slice(2).join(" ").trim();
  if (oneShot) {
    console.log(`you> ${oneShot}`);
    await ask(oneShot);
  } else {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    console.log(dim("Type a request (for example: buy a keyboard). Ctrl+C or 'exit' to quit.\n"));
    while (true) {
      const line = (await rl.question("you> ").catch(() => "exit")).trim();
      if (!line) continue;
      if (/^(exit|quit)$/i.test(line)) break;
      await ask(line);
    }
    rl.close();
  }
  await mcp.close();
}

main().catch((e) => {
  console.error(`\n${e instanceof Error ? e.message : e}\n`);
  process.exit(1);
});
