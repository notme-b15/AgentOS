import { useData } from "../data/DataProvider";
import { fmtDateTime, formatINR } from "../lib/format";
import { StatusBadge } from "../components/DecisionBadge";

export function Approvals() {
  const { approvals, nameOf } = useData();
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold">Approvals</h1>
        <p className="text-sm text-slate-400">
          Purchases above an agent's approval threshold wait here for a human. Approve and deny buttons arrive in Phase 6.
        </p>
      </div>
      <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900">
        <table className="w-full min-w-[720px] text-left text-sm">
          <thead className="border-b border-slate-800 text-xs uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-4 py-3">Requested</th><th className="px-4 py-3">Agent</th>
              <th className="px-4 py-3">Item</th><th className="px-4 py-3">Amount</th><th className="px-4 py-3">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800">
            {approvals.length === 0 && (
              <tr><td colSpan={5} className="px-4 py-10 text-center text-slate-500">No approval requests yet.</td></tr>
            )}
            {approvals.map((a) => (
              <tr key={a.id}>
                <td className="px-4 py-3 text-slate-400">{fmtDateTime(a.created_at)}</td>
                <td className="px-4 py-3">{nameOf(a.agent_id)}</td>
                <td className="px-4 py-3 text-slate-300">
                  {a.action} · {a.params.product_id ?? "?"}{(a.params.qty ?? 1) > 1 ? ` ×${a.params.qty}` : ""}
                </td>
                <td className="px-4 py-3 tabular-nums">{a.amount != null ? formatINR(a.amount) : "—"}</td>
                <td className="px-4 py-3"><StatusBadge status={a.status} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
