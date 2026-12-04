import { useState } from "react";
import { useData } from "../data/DataProvider";
import { api, describeError } from "../lib/api";
import { fmtDateTime, formatINR } from "../lib/format";
import { StatusBadge } from "../components/DecisionBadge";

export function Approvals() {
  const { approvals, agents, spent } = useData();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const productName = (id: string) => id.replace(/^p_/, "").replaceAll("_", " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());

  const decide = async (id: string, decision: "approved" | "denied") => {
    if (decision === "approved") {
      const approval = approvals.find((item) => item.id === id);
      const agent = approval && agents.find((item) => item.id === approval.agent_id);
      const isPurchase = approval?.action === "purchase";
      const actionDescription = approval?.params.request_summary ?? approval?.action ?? "request";
      const amount = approval?.amount == null ? "unknown amount" : formatINR(approval.amount);
      const budget = approval && agent?.policy
        ? ` Current total spend today (all approved purchases): ${formatINR(spent[approval.agent_id] ?? 0)} of ${formatINR(agent.policy.daily_budget)}.`
        : "";
      const prompt = isPurchase
        ? `Approve ${amount} for ${agent?.name ?? "this agent"}?${budget} The purchase will execute immediately.`
        : `Approve “${actionDescription}” for ${agent?.name ?? "this agent"}? The action will execute immediately.`;
      if (!window.confirm(prompt)) return;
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
        <p className="text-sm text-slate-400">Review agent requests that need a human decision. Approved purchases and approved controlled actions execute immediately.</p>
      </div>
      {error && <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-200">{error}</p>}
      <div className="scroll-panel rounded-xl border border-slate-800 bg-slate-900">
        <table className="w-full min-w-[900px] text-left text-sm">
          <thead className="sticky top-0 border-b border-slate-800 bg-slate-900 text-xs uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-4 py-3">Requested</th><th className="px-4 py-3">Agent</th>
              <th className="px-4 py-3">Request</th><th className="px-4 py-3">Amount</th>
              <th className="px-4 py-3">Current spend today</th><th className="px-4 py-3">Status / outcome</th>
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
                  <td className="px-4 py-3">
                    <a href={`#/agents/${a.agent_id}`} className="text-sky-300 hover:underline">{agent?.name ?? a.agent_id}</a>
                    {agent && <p className="mt-1 max-w-[140px] truncate font-mono text-[10px] text-slate-500" title={a.agent_id}>{a.agent_id}</p>}
                  </td>
                  <td className="px-4 py-3 text-slate-300">
                    {a.params.request_summary ?? `${a.action} · ${a.params.product_id ? productName(a.params.product_id) : a.params.ticket_id ?? a.params.service ?? a.params.title ?? "request"}`}{(a.params.qty ?? 1) > 1 ? ` ×${a.params.qty}` : ""}
                    {a.params.reason && <p className="mt-1 max-w-xs text-xs text-slate-400">{a.params.reason}</p>}
                    {a.params.firewall?.summary && <p className="mt-1 max-w-xs text-xs text-amber-300">Firewall hold: {a.params.firewall.summary}</p>}
                  </td>
                  <td className="px-4 py-3 tabular-nums">{a.amount != null && a.amount > 0 ? formatINR(a.amount) : "—"}</td>
                  <td className="px-4 py-3 text-xs text-slate-400">
                    {a.action === "purchase" ? <><span>{formatINR(used)} total approved spend</span>
                      {agent?.policy && <p className="mt-1 text-slate-500">of {formatINR(agent.policy.daily_budget)} daily budget</p>}</>
                      : <span>Non-purchase action</span>}
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge status={a.status} />
                    {a.note && <p className="mt-1 max-w-xs text-xs text-slate-400">{a.note}</p>}
                    {(a.result?.order_id || a.result?.id) && <p className="mt-1 text-xs text-emerald-300">Completed · {String(a.result.order_id ?? a.result.id)}</p>}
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
