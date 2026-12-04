import { useMemo, useState, type FormEvent } from "react";
import { useData } from "../data/DataProvider";
import { api, describeError } from "../lib/api";
import { formatINR, rupeesToPaise } from "../lib/format";
import { BudgetMeter } from "../components/BudgetMeter";
import { PassportModal } from "../components/PassportModal";
import { StatusBadge } from "../components/DecisionBadge";
import type { RegisterResult } from "../types";

const SCOPES = [
  { id: "search_products", label: "Search products" },
  { id: "check_budget", label: "Check budget" },
  { id: "purchase", label: "Purchase" },
  { id: "delegate", label: "Discover and delegate" },
  { id: "read_tickets", label: "Read IT tickets" },
  { id: "create_tickets", label: "Create IT tickets" },
  { id: "restart_service", label: "Request service restart (approval)" },
];

function RegisterForm({ onCreated, onCancel }: { onCreated: (r: RegisterResult) => void; onCancel: () => void }) {
  const [name, setName] = useState("Shopping Agent");
  const [scopes, setScopes] = useState<string[]>(["search_products", "check_budget", "purchase"]);
  const [cap, setCap] = useState("5000");
  const [daily, setDaily] = useState("15000");
  const [thr, setThr] = useState("4000");
  const [ttl, setTtl] = useState("120");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const problem = useMemo(() => {
    const [c, d, t, m] = [cap, daily, thr, ttl].map(Number);
    if (!name.trim()) return "Give the agent a name";
    if (scopes.length === 0) return "Select at least one permission";
    if (![c, d, t].every((n) => Number.isFinite(n) && n > 0)) return "Limits must be positive amounts";
    if (t > c) return "Approval threshold must be at most the per-purchase limit";
    if (c > d) return "Per-purchase limit must be at most the daily budget";
    if (!Number.isFinite(m) || m < 1 || m > 10080) return "Passport lifetime must be 1 to 10080 minutes";
    return null;
  }, [name, scopes, cap, daily, thr, ttl]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (problem) return;
    setBusy(true); setErr(null);
    try {
      const out = await api<RegisterResult>("/agents", {
        method: "POST",
        body: JSON.stringify({
          name: name.trim(), scopes,
          max_per_txn: rupeesToPaise(Number(cap)),
          daily_budget: rupeesToPaise(Number(daily)),
          approval_threshold: rupeesToPaise(Number(thr)),
          ttl_seconds: Math.round(Number(ttl) * 60),
        }),
      });
      onCreated(out);
    } catch (e) { setErr(describeError(e)); }
    setBusy(false);
  };

  const field = "mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm outline-none focus:border-sky-500";
  return (
    <form onSubmit={submit} className="rounded-xl border border-slate-800 bg-slate-900 p-5">
      <h2 className="text-lg font-semibold">Register an agent</h2>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <label className="text-sm text-slate-300 sm:col-span-2">Name
          <input value={name} onChange={(e) => setName(e.target.value)} className={field} />
        </label>
        <fieldset className="sm:col-span-2">
          <legend className="text-sm text-slate-300">Permissions</legend>
          <div className="mt-2 flex flex-wrap gap-4">
            {SCOPES.map((s) => (
              <label key={s.id} className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={scopes.includes(s.id)}
                  onChange={(e) => setScopes((cur) => e.target.checked ? [...cur, s.id] : cur.filter((x) => x !== s.id))} />
                {s.label}
              </label>
            ))}
          </div>
          <p className="mt-2 text-xs text-slate-500">IT ticket actions do not spend from the purchase budget. Service restart requests always wait for human approval.</p>
        </fieldset>
        <label className="text-sm text-slate-300">Max per purchase (₹)
          <input inputMode="numeric" value={cap} onChange={(e) => setCap(e.target.value)} className={field} />
        </label>
        <label className="text-sm text-slate-300">Daily budget (₹)
          <input inputMode="numeric" value={daily} onChange={(e) => setDaily(e.target.value)} className={field} />
        </label>
        <label className="text-sm text-slate-300">Human approval above (₹)
          <input inputMode="numeric" value={thr} onChange={(e) => setThr(e.target.value)} className={field} />
        </label>
        <label className="text-sm text-slate-300">Passport lifetime (minutes)
          <input inputMode="numeric" value={ttl} onChange={(e) => setTtl(e.target.value)} className={field} />
        </label>
      </div>
      {(problem || err) && <p className="mt-4 text-sm text-red-300">{err ?? problem}</p>}
      <div className="mt-5 flex gap-2">
        <button type="submit" disabled={busy || !!problem}
          className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-medium hover:bg-sky-500 disabled:opacity-50">
          {busy ? "Registering…" : "Register and issue passport"}
        </button>
        <button type="button" onClick={onCancel} className="rounded-lg border border-slate-700 px-4 py-2 text-sm hover:bg-slate-800">
          Cancel
        </button>
      </div>
    </form>
  );
}

export function Agents() {
  const { agents, spent } = useData();
  const [showForm, setShowForm] = useState(false);
  const [issued, setIssued] = useState<RegisterResult | null>(null);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">Agents</h1>
          <p className="text-sm text-slate-400">Identities, limits and today's spend</p>
        </div>
        {!showForm && (
          <button onClick={() => setShowForm(true)} className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-medium hover:bg-sky-500">
            Register agent
          </button>
        )}
      </div>

      {showForm && (
        <RegisterForm onCancel={() => setShowForm(false)}
          onCreated={(r) => { setIssued(r); setShowForm(false); }} />
      )}

      <div className="scroll-panel rounded-xl border border-slate-800 bg-slate-900">
        <table className="w-full min-w-[820px] text-left text-sm">
          <thead className="sticky top-0 border-b border-slate-800 bg-slate-900 text-xs uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-4 py-3">Agent</th><th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Limits</th><th className="px-4 py-3 w-64">Budget</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800">
            {agents.length === 0 && (
              <tr><td colSpan={4} className="px-4 py-10 text-center text-slate-500">No agents yet.</td></tr>
            )}
            {agents.map((a) => (
              <tr key={a.id} className="hover:bg-slate-800/40">
                <td className="px-4 py-3">
                  <a href={`#/agents/${a.id}`} className="font-medium text-sky-300 hover:underline">{a.name}</a>
                  <p className="font-mono text-xs text-slate-500">{a.id}</p>
                  <p className="text-xs text-slate-500">owner {a.owner}</p>
                </td>
                <td className="px-4 py-3"><StatusBadge status={a.status} /></td>
                <td className="px-4 py-3 text-xs text-slate-400">
                  {a.policy ? (<>
                    <p>{formatINR(a.policy.max_per_txn)} per purchase</p>
                    <p>approval above {formatINR(a.policy.approval_threshold)}</p>
                    <p className="text-slate-500">{a.policy.scopes.join(", ")}</p>
                  </>) : "no policy"}
                </td>
                <td className="px-4 py-3">
                  {a.policy && <BudgetMeter spent={spent[a.id] ?? 0} budget={a.policy.daily_budget} />}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {issued && <PassportModal result={issued} onClose={() => setIssued(null)} />}
    </div>
  );
}
