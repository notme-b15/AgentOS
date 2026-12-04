import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, describeError } from "../lib/api";
import { useData } from "../data/DataProvider";

type AssistantAgent = { id: string; name: string; status: string; policies: Array<{ scopes: string[] }> | { scopes: string[] } | null };
type AssistantStatus = { gemini_configured: boolean; model: string; fallback_model?: string | null };
type GeminiDiagnostic = { ok: boolean; model?: string; diagnostic: string };
type ToolEvent = { action: string; status: "allowed" | "blocked" | "pending"; summary: string };
type ChatItem = { role: "user" | "assistant"; text: string; actions?: ToolEvent[] };

const card = "rounded-xl border border-slate-800 bg-slate-900 p-5";

const safeStorageGet = (key: string) => {
  try { return sessionStorage.getItem(key); } catch { return null; }
};
const safeStorageSet = (key: string, value: string) => {
  try { sessionStorage.setItem(key, value); } catch { /* Private browsing may block storage. */ }
};
const ownerKey = (owner: string) => encodeURIComponent(owner.toLowerCase());
const lastAgentKey = (owner: string) => `agentos:${ownerKey(owner)}:assistant-agent`;
const chatKey = (owner: string, agentId: string) => `agentos:${ownerKey(owner)}:assistant-chat:${agentId}`;
function savedMessages(owner: string, agentId: string): ChatItem[] {
  try {
    const parsed: unknown = JSON.parse(safeStorageGet(chatKey(owner, agentId)) ?? "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is ChatItem => item &&
      (item.role === "user" || item.role === "assistant") && typeof item.text === "string");
  } catch { return []; }
}

export function Assistant({ owner }: { owner: string }) {
  const { version } = useData();
  const [agents, setAgents] = useState<AssistantAgent[]>([]);
  const [gemini, setGemini] = useState<AssistantStatus | null>(null);
  const [agentId, setAgentId] = useState(() => safeStorageGet(lastAgentKey(owner)) ?? "");
  const [messages, setMessages] = useState<ChatItem[]>(() => {
    const id = safeStorageGet(lastAgentKey(owner));
    return id ? savedMessages(owner, id) : [];
  });
  const [restoredAgent, setRestoredAgent] = useState(() => safeStorageGet(lastAgentKey(owner)) ?? "");
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [diagnostic, setDiagnostic] = useState<GeminiDiagnostic | null>(null);
  const [checkingGemini, setCheckingGemini] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let live = true;
    Promise.all([api<AssistantAgent[]>("/assistant/agents"), api<AssistantStatus>("/assistant/status")]).then(([rows, status]) => {
      if (!live) return;
      setAgents(rows); setGemini(status);
      setAgentId((current) => rows.some((row) => row.id === current) ? current : rows[0]?.id || "");
    }).catch((e) => live && setError(describeError(e))).finally(() => live && setLoading(false));
    return () => { live = false; };
  }, [version]);

  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" }); }, [messages, busy]);
  useEffect(() => {
    if (!agentId) return;
    safeStorageSet(lastAgentKey(owner), agentId);
    if (restoredAgent !== agentId) {
      setMessages(savedMessages(owner, agentId));
      setRestoredAgent(agentId);
    }
  }, [owner, agentId, restoredAgent]);
  useEffect(() => {
    if (agentId && restoredAgent === agentId) safeStorageSet(chatKey(owner, agentId), JSON.stringify(messages));
  }, [owner, agentId, restoredAgent, messages]);

  const selected = agents.find((agent) => agent.id === agentId);
  const policy = Array.isArray(selected?.policies) ? selected?.policies[0] : selected?.policies;

  const checkGemini = async () => {
    setCheckingGemini(true); setDiagnostic(null);
    try { setDiagnostic(await api<GeminiDiagnostic>("/assistant/diagnose")); }
    catch (e) { setDiagnostic({ ok: false, diagnostic: describeError(e) }); }
    finally { setCheckingGemini(false); }
  };

  const send = async (event: FormEvent) => {
    event.preventDefault();
    const message = draft.trim();
    if (!message || !agentId || busy) return;
    setDraft(""); setError(null); setBusy(true);
    const previous = messages;
    setMessages((current) => [...current, { role: "user", text: message }]);
    try {
      const result = await api<{ reply: string; actions: ToolEvent[] }>("/assistant/chat", {
        method: "POST",
        body: JSON.stringify({
          agent_id: agentId, message,
          history: previous.map(({ role, text }) => ({ role, text })),
        }),
      });
      setMessages((current) => [...current, { role: "assistant", text: result.reply, actions: result.actions }]);
    } catch (e) {
      setError(describeError(e));
      setMessages((current) => current.filter((item, index) => index !== current.length - 1 || item.role !== "user"));
      setDraft(message);
    } finally { setBusy(false); }
  };

  return <div className="mx-auto flex max-w-5xl flex-col gap-5">
    <header>
      <h1 className="text-2xl font-bold">Agent assistant</h1>
      <p className="mt-1 text-sm text-slate-400">Use Gemini through your AgentOS agent. Shopping and IT-helpdesk actions still pass through the signed policy gateway.</p>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button onClick={checkGemini} disabled={checkingGemini || !gemini?.gemini_configured}
          className="rounded-lg border border-slate-700 px-3 py-2 text-xs text-slate-200 hover:bg-slate-800 disabled:opacity-50">
          {checkingGemini ? "Checking Gemini…" : "Check Gemini connection"}
        </button>
        {diagnostic && <p role="status" className={`text-xs ${diagnostic.ok ? "text-emerald-300" : "text-amber-200"}`}>
          {diagnostic.diagnostic}{diagnostic.model ? ` (model: ${diagnostic.model})` : ""}
        </p>}
      </div>
    </header>

    {error && <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-200">{error}</p>}
    {gemini && !gemini.gemini_configured && <section role="status" className="rounded-xl border border-amber-600/40 bg-amber-950/30 p-4 text-sm text-amber-100">
      <p className="font-semibold">Gemini needs server setup</p>
      <p className="mt-1 text-amber-200/80">The API host needs a <code>GEMINI_API_KEY</code> secret before chat can run. Add it in the server deployment settings; never enter it in this dashboard or browser.</p>
    </section>}
    {loading ? <p className="text-sm text-slate-400">Loading your active agents…</p> : agents.length === 0 ? <section className={card}>
      <h2 className="font-semibold">No active agents available</h2>
      <p className="mt-2 text-sm text-slate-400">Register an agent first, then enable only the permissions it needs for shopping or IT helpdesk work.</p>
      <a href="#/agents" className="mt-4 inline-block rounded-lg bg-sky-600 px-3 py-2 text-sm text-white">Open Agents</a>
    </section> : <>
      <section className={`${card} flex flex-wrap items-center justify-between gap-4`}>
        <label className="min-w-64 flex-1 text-sm text-slate-300">Act as
          <select value={agentId} onChange={(e) => setAgentId(e.target.value)} className="mt-1 block w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100">
            {agents.map((agent) => <option key={agent.id} value={agent.id}>{agent.name}</option>)}
          </select>
        </label>
        <div className="text-right text-xs text-slate-500">
          <p>Permissions: {policy?.scopes?.join(", ") ?? "none"}</p>
          {gemini?.gemini_configured && <p>Gemini model: {gemini.model}{gemini.fallback_model ? ` (fallback: ${gemini.fallback_model})` : ""}</p>}
        </div>
      </section>

      <section className={`${card} flex h-[65vh] min-h-[24rem] max-h-[48rem] flex-col`}>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain pb-4">
          {messages.length === 0 && <div className="mx-auto mt-10 max-w-2xl text-center">
            <h2 className="text-lg font-semibold">What should your agent do?</h2>
            <p className="mt-2 text-sm text-slate-400">Try asking it to find a keyboard, list IT tickets, create a routine helpdesk ticket, or request a service restart for human approval. Available actions depend on this agent’s permissions.</p>
          </div>}
          {messages.map((item, index) => <article key={`${index}-${item.role}`} className={`max-w-3xl rounded-xl px-4 py-3 ${item.role === "user" ? "ml-auto bg-sky-950/70" : "mr-auto bg-slate-950"}`}>
            <p className="whitespace-pre-wrap text-sm leading-6">{item.text}</p>
            {!!item.actions?.length && <div className="mt-3 space-y-1 border-t border-slate-800 pt-2">
              {item.actions.map((action, actionIndex) => <p key={`${action.action}-${actionIndex}`} className={`text-xs ${action.status === "blocked" ? "text-red-300" : action.status === "pending" ? "text-amber-300" : "text-emerald-300"}`}>
                {action.action.replaceAll("_", " ")}: {action.summary}
              </p>)}
            </div>}
          </article>)}
          {busy && <p className="text-sm text-slate-400" role="status">Gemini is working through the AgentOS gateway…</p>}
          <div ref={endRef} />
        </div>
        <form onSubmit={send} className="flex gap-2 border-t border-slate-800 pt-4">
          <input value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={2000} disabled={busy || !agentId}
            placeholder="Ask your agent…" className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-3 text-sm text-slate-100 placeholder:text-slate-600 disabled:opacity-60" />
          <button disabled={busy || !draft.trim() || !agentId || !gemini?.gemini_configured} className="rounded-lg bg-sky-600 px-5 py-2 text-sm font-medium text-white hover:bg-sky-500 disabled:opacity-50">{busy ? "Working…" : "Send"}</button>
        </form>
      </section>
      <p className="text-xs text-slate-500">A passport is created and held by the server for each request. It is never sent to the browser. Human approvals appear on the Approvals page.</p>
    </>}
  </div>;
}
