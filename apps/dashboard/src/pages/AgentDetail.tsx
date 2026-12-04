import { useEffect, useState, type FormEvent } from "react";
import { useData } from "../data/DataProvider";
import { api, describeError } from "../lib/api";
import { supabase } from "../lib/supabase";
import { fmtDateTime, fmtTime, formatINR, rupeesToPaise } from "../lib/format";
import { BudgetMeter } from "../components/BudgetMeter";
import { FeedList } from "../components/FeedRow";
import { StatusBadge } from "../components/DecisionBadge";
import { PassportModal } from "../components/PassportModal";
import type { RegisterResult } from "../types";
import type { TxRow } from "../types";

export function AgentDetail({ id }: { id: string }) {
  const { agents, spent, events, nameOf, version } = useData();
  const agent = agents.find((a) => a.id === id);
  const [txs, setTxs] = useState<TxRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [showLimits, setShowLimits] = useState(false);
  const [showMission, setShowMission] = useState(false);
  const [missionTask, setMissionTask] = useState("Buy computer accessories for a desk setup");
  const [missionCategory, setMissionCategory] = useState("computer_accessories");
  const [missionQuantity, setMissionQuantity] = useState("3");
  const [missionBudget, setMissionBudget] = useState("5000");
  const [missionTtl, setMissionTtl] = useState("60");
  const [cap, setCap] = useState("");
  const [daily, setDaily] = useState("");
  const [threshold, setThreshold] = useState("");
  const [policyScopes, setPolicyScopes] = useState<string[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [issued, setIssued] = useState<RegisterResult | null>(null);

  useEffect(() => {
    supabase.from("transactions").select("*").eq("agent_id", id)
      .order("created_at", { ascending: false }).limit(15)
      .then(({ data }) => setTxs((data ?? []) as TxRow[]));
  }, [id, version]);

  if (!agent) {
    return (
      <div>
        <a href="#/agents" className="text-sm text-sky-400 hover:underline">← Agents</a>
        <p className="mt-6 text-slate-400">Agent not found (or still loading).</p>
      </div>
    );
  }
  const p = agent.policy;
  const isActive = agent.status === "active";
  const showPassport = (out: any) => setIssued({
    ...out, agent: { ...out.agent, policy: out.policy },
  } as RegisterResult);
  const rotate = async () => {
    setBusy(true); setError(null); setMessage(null);
    try { showPassport(await api(`/agents/${id}/passport`, { method: "POST", body: JSON.stringify({}) })); }
    catch (e) { setError(describeError(e)); }
    finally { setBusy(false); }
  };
  const revoke = async () => {
    if (!window.confirm(`Revoke ${agent.name}? Its current passport will stop working immediately.`)) return;
    setBusy(true); setError(null); setMessage(null);
    try { await api(`/agents/${id}/revoke`, { method: "POST", body: "{}" }); setMessage("Agent revoked. Its next gateway call will be denied."); }
    catch (e) { setError(describeError(e)); }
    finally { setBusy(false); }
  };
  const editLimits = async (e: FormEvent) => {
    e.preventDefault();
    if (!p) return;
    const values = [Number(cap), Number(daily), Number(threshold)];
    if (!values.every((n) => Number.isFinite(n) && n > 0)) { setError("Limits must be positive rupee amounts."); return; }
    if (values[2] > values[0] || values[0] > values[1]) { setError("Approval threshold must be at most the purchase limit, and the purchase limit at most the daily budget."); return; }
    setBusy(true); setError(null); setMessage(null);
    try {
      const out = await api<any>(`/agents/${id}/policy`, { method: "PUT", body: JSON.stringify({
        scopes: policyScopes, max_per_txn: rupeesToPaise(values[0]), daily_budget: rupeesToPaise(values[1]),
        approval_threshold: rupeesToPaise(values[2]), ttl_seconds: 7200,
      }) });
      setShowLimits(false); showPassport(out);
    } catch (err) { setError(describeError(err)); }
    finally { setBusy(false); }
  };
  const createMission = async (e: FormEvent) => {
    e.preventDefault();
    if (!p) return;
    const budget = Number(missionBudget);
    const quantity = Number(missionQuantity);
    const ttlMinutes = Number(missionTtl);
    if (!missionTask.trim() || !Number.isFinite(budget) || budget <= 0
      || rupeesToPaise(budget) > p.daily_budget || !Number.isInteger(quantity) || quantity < 1 || quantity > 100
      || !Number.isInteger(ttlMinutes) || ttlMinutes < 1 || ttlMinutes > 1440) {
      setError("Enter a task, a budget within the agent daily budget, quantity 1–100, and expiry 1–1440 minutes.");
      return;
    }
    setBusy(true); setError(null); setMessage(null);
    try {
      const out = await api<any>(`/agents/${id}/missions`, { method: "POST", body: JSON.stringify({
        task: missionTask.trim(), category: missionCategory, max_quantity: quantity,
        budget: rupeesToPaise(budget), ttl_seconds: ttlMinutes * 60,
      }) });
      showPassport(out);
      setShowMission(false);
    } catch (err) { setError(describeError(err)); }
    finally { setBusy(false); }
  };
  const mine = events.filter((e) => e.agent_id === id).slice(0, 25);
  const productName = (id: unknown) => typeof id === "string"
    ? id.replace(/^p_/, "").replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase())
    : null;
  const row = (k: string, v: string) => (
    <div className="flex justify-between py-1.5 text-sm"><dt className="text-slate-400">{k}</dt><dd>{v}</dd></div>
  );

  return (
    <div className="space-y-6">
      <a href="#/agents" className="text-sm text-sky-400 hover:underline">← Agents</a>
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-bold">{agent.name}</h1>
        <StatusBadge status={agent.status} />
      </div>
      <p className="font-mono text-xs text-slate-500">{agent.id}</p>
      {error && <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-200">{error}</p>}
      {message && <p role="status" className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm text-emerald-200">{message}</p>}
      <section className="rounded-xl border border-slate-800 bg-slate-900 p-5">
        <h2 className="font-semibold">Agent controls</h2>
        <p className="mt-1 text-sm text-slate-400">Rotating or changing limits issues a new passport and invalidates the previous one.</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <button disabled={!isActive || busy} onClick={rotate} className="rounded-lg border border-slate-700 px-3 py-2 text-sm hover:bg-slate-800 disabled:opacity-50">Rotate passport</button>
          <button disabled={!isActive || busy || !p} onClick={() => {
            setCap(((p?.max_per_txn ?? 0) / 100).toString());
            setDaily(((p?.daily_budget ?? 0) / 100).toString());
            setThreshold(((p?.approval_threshold ?? 0) / 100).toString());
            setPolicyScopes(p?.scopes ?? []);
            setShowLimits((v) => !v); setError(null);
          }} className="rounded-lg border border-slate-700 px-3 py-2 text-sm hover:bg-slate-800 disabled:opacity-50">Edit limits</button>
          <button disabled={!isActive || busy || !p || !p.scopes.includes("purchase")} onClick={() => {
            setMissionBudget(((p?.daily_budget ?? 0) / 100).toString());
            setShowMission((v) => !v); setError(null);
          }} className="rounded-lg border border-sky-700 px-3 py-2 text-sm text-sky-200 hover:bg-sky-950 disabled:opacity-50">Issue task passport</button>
          <button disabled={!isActive || busy} onClick={revoke} className="rounded-lg bg-red-900 px-3 py-2 text-sm hover:bg-red-800 disabled:opacity-50">Revoke agent</button>
        </div>
        {showMission && <form onSubmit={createMission} className="mt-4 grid gap-3 sm:grid-cols-2">
          <label className="text-xs text-slate-400 sm:col-span-2">Task description
            <input value={missionTask} maxLength={160} onChange={(e) => setMissionTask(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100" />
          </label>
          <label className="text-xs text-slate-400">Allowed product category
            <select value={missionCategory} onChange={(e) => setMissionCategory(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100">
              <option value="stationery">Stationery</option><option value="computer_accessories">Computer accessories</option>
              <option value="computers">Computers</option><option value="furniture">Furniture</option>
            </select>
          </label>
          <label className="text-xs text-slate-400">Maximum total quantity
            <input type="number" min="1" max="100" step="1" value={missionQuantity} onChange={(e) => setMissionQuantity(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100" />
          </label>
          <label className="text-xs text-slate-400">Mission budget (₹)
            <input type="number" min="0.01" step="0.01" value={missionBudget} onChange={(e) => setMissionBudget(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100" />
          </label>
          <label className="text-xs text-slate-400">Expires in (minutes, max 1440)
            <input type="number" min="1" max="1440" step="1" value={missionTtl} onChange={(e) => setMissionTtl(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100" />
          </label>
          <div className="flex gap-2 sm:col-span-2"><button disabled={busy} className="rounded-lg bg-sky-600 px-3 py-2 text-sm disabled:opacity-50">{busy ? "Issuing…" : "Issue mission passport"}</button><button type="button" onClick={() => setShowMission(false)} className="rounded-lg border border-slate-700 px-3 py-2 text-sm">Cancel</button></div>
        </form>}
        {showLimits && <form onSubmit={editLimits} className="mt-4 grid gap-3 sm:grid-cols-3">
          <fieldset className="sm:col-span-3">
            <legend className="text-xs text-slate-400">Permissions</legend>
            <div className="mt-2 flex flex-wrap gap-4">{[
              ["search_products", "Search products"], ["check_budget", "Check budget"],
              ["purchase", "Purchase"], ["delegate", "Discover and delegate"],
              ["read_tickets", "Read IT tickets"], ["create_tickets", "Create IT tickets"],
              ["restart_service", "Request service restart"],
            ].map(([scope, label]) => <label key={scope} className="flex items-center gap-2 text-xs text-slate-300">
              <input type="checkbox" checked={policyScopes.includes(scope)}
                onChange={(e) => setPolicyScopes((cur) => e.target.checked ? [...cur, scope] : cur.filter((value) => value !== scope))} />
              {label}
            </label>)}</div>
          </fieldset>
          <label className="text-xs text-slate-400">Max per purchase (₹)<input type="number" min="0.01" step="0.01" value={cap} onChange={(e) => setCap(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100" /></label>
          <label className="text-xs text-slate-400">Daily budget (₹)<input type="number" min="0.01" step="0.01" value={daily} onChange={(e) => setDaily(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100" /></label>
          <label className="text-xs text-slate-400">Approval above (₹)<input type="number" min="0.01" step="0.01" value={threshold} onChange={(e) => setThreshold(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100" /></label>
          <div className="flex gap-2 sm:col-span-3"><button disabled={busy} className="rounded-lg bg-sky-600 px-3 py-2 text-sm disabled:opacity-50">{busy ? "Saving…" : "Save limits and issue passport"}</button><button type="button" onClick={() => setShowLimits(false)} className="rounded-lg border border-slate-700 px-3 py-2 text-sm">Cancel</button></div>
        </form>}
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-xl border border-slate-800 bg-slate-900 p-5">
          <h2 className="mb-3 font-semibold">Passport policy</h2>
          {p ? (<>
            <BudgetMeter spent={spent[id] ?? 0} budget={p.daily_budget} />
            <dl className="mt-4 divide-y divide-slate-800">
              {row("Max per purchase", formatINR(p.max_per_txn))}
              {row("Daily budget", formatINR(p.daily_budget))}
              {row("Human approval above", formatINR(p.approval_threshold))}
              {row("Permissions", p.scopes.join(", "))}
              {row("Passport version", `v${agent.token_version}`)}
              {row("Owner", agent.owner)}
              {row("Registered", fmtDateTime(agent.created_at))}
            </dl>
          </>) : <p className="text-sm text-slate-500">No policy found.</p>}
        </section>

        <section className="rounded-xl border border-slate-800 bg-slate-900 p-5">
          <h2 className="mb-3 font-semibold">Recent transactions</h2>
          {txs.length === 0 ? <p className="text-sm text-slate-500">No transactions yet.</p> : (
            <ul className="scroll-panel divide-y divide-slate-800">
              {txs.map((t) => (
                <li key={t.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                  <span className="shrink-0 font-mono text-xs text-slate-500">{fmtTime(t.created_at)}</span>
                  {(() => {
                    const purchase = events.find((event) => event.agent_id === id && event.action === "purchase"
                      && event.decision === "allowed" && event.payload?.transaction_id === t.id);
                    const item = productName(purchase?.payload?.product_id);
                    const qty = Number(purchase?.payload?.qty ?? 1);
                    return <span className="min-w-0 flex-1 px-2 text-slate-300">
                      <span className="block truncate">{item ?? t.merchant ?? "Purchase"}{item && qty > 1 ? ` ×${qty}` : ""}</span>
                      {item && <span className="block truncate text-xs text-slate-500">{t.merchant ?? "Merchant unavailable"}</span>}
                    </span>;
                  })()}
                  <span className="mr-3 tabular-nums">{formatINR(t.amount)}</span>
                  <StatusBadge status={t.status} />
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section>
        <h2 className="mb-3 font-semibold">Activity</h2>
        <div className="rounded-xl border border-slate-800 bg-slate-900">
          <FeedList rows={mine} nameOf={nameOf} empty="No activity for this agent yet." />
        </div>
      </section>
      {issued && <PassportModal result={issued} onClose={() => setIssued(null)} />}
    </div>
  );
}
