import { useState } from "react";
import { useData } from "../data/DataProvider";
import { api, describeError } from "../lib/api";
import { fmtDateTime, formatINR } from "../lib/format";
import { StatusBadge } from "../components/DecisionBadge";

export function Approvals() {
  const { approvals, agents, spent } = useData();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const decide = async (id: string, decision: "approved" | "denied") => {
    if (decision === "approved") {
      const approval = approvals.find((item) => item.id === id);
      const agent = approval && agents.find((item) => item.id === approval.agent_id);
      const amount = approval?.amount == null ? "unknown amount" : formatINR(approval.amount);
      const budget = approval && agent?.policy
        ? ` Budget used today: ${formatINR(spent[approval.agent_id] ?? 0)} of ${formatINR(agent.policy.daily_budget)}.`
        : "";
      if (!window.confirm(`Approve ${amount} for ${agent?.name ?? "this agent"}?${budget} The purchase will execute immediately.`)) return;
    }
    setBusy(id); setError(null);
    try {
      await api(`/approvals/${id}/decide`, {
        method: "POST", body: JSON.stringify({ decision }),
      });
    } catch (e) { setError(describeError(e)); }
    finally { setBusy(null); }
  };

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold">Approvals</h1>
        <p className="text-sm text-slate-400">Review the purchase and current budget before deciding. Approved purchases execute immediately.</p>
      </div>
      {error && <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-200">{error}</p>}
      <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900">
        <table className="w-full min-w-[900px] text-left text-sm">
          <thead className="border-b border-slate-800 text-xs uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-4 py-3">Requested</th><th className="px-4 py-3">Agent</th>
              <th className="px-4 py-3">Item</th><th className="px-4 py-3">Amount</th>
              <th className="px-4 py-3">Budget used today</th><th className="px-4 py-3">Status / outcome</th>
              <th className="px-4 py-3">Decision</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800">
            {approvals.length === 0 && (
              <tr><td colSpan={7} className="px-4 py-10 text-center text-slate-500">No approval requests yet.</td></tr>
            )}
            {approvals.map((a) => {
              const agent = agents.find((x) => x.id === a.agent_id);
              const used = spent[a.agent_id] ?? 0;
              const pending = a.status === "pending";
              return (
                <tr key={a.id}>
                  <td className="px-4 py-3 text-slate-400">{fmtDateTime(a.created_at)}</td>
                  <td className="px-4 py-3">{agent?.name ?? a.agent_id}</td>
                  <td className="px-4 py-3 text-slate-300">
                    {a.action} · {a.params.product_id ?? "?"}{(a.params.qty ?? 1) > 1 ? ` ×${a.params.qty}` : ""}
                  </td>
                  <td className="px-4 py-3 tabular-nums">{a.amount != null ? formatINR(a.amount) : "—"}</td>
                  <td className="px-4 py-3 text-xs text-slate-400">
                    {formatINR(used)} used{agent?.policy ? ` of ${formatINR(agent.policy.daily_budget)}` : ""}
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge status={a.status} />
                    {a.note && <p className="mt-1 max-w-xs text-xs text-slate-400">{a.note}</p>}
                    {a.result?.order_id && <p className="mt-1 text-xs text-emerald-300">Order {a.result.order_id}</p>}
                  </td>
                  <td className="px-4 py-3">
                    {pending ? <div className="flex gap-2">
                      <button disabled={busy !== null} onClick={() => decide(a.id, "approved")}
                        className="rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-medium hover:bg-emerald-600 disabled:opacity-50">
                        {busy === a.id ? "Working…" : "Approve"}
                      </button>
                      <button disabled={busy !== null} onClick={() => decide(a.id, "denied")}
                        className="rounded-md bg-red-900 px-3 py-1.5 text-xs font-medium hover:bg-red-800 disabled:opacity-50">
                        Deny
                      </button>
                    </div> : <span className="text-xs text-slate-500">{a.decided_at ? fmtDateTime(a.decided_at) : "—"}</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
