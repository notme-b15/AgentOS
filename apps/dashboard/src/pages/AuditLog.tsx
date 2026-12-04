import { useData } from "../data/DataProvider";
import { fmtDateTime, shortHash } from "../lib/format";
import { DecisionBadge } from "../components/DecisionBadge";
import { IntegrityBadge } from "../components/IntegrityBadge";

export function AuditLog() {
  const { events, nameOf, integrity } = useData();
  const rows = events.slice(0, 200);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Audit log</h1>
          <p className="text-sm text-slate-400">
            Append-only and hash-chained: each entry's hash covers the previous entry's hash, so editing history breaks the chain.
          </p>
        </div>
        <IntegrityBadge />
      </div>
      <div className="scroll-panel rounded-xl border border-slate-800 bg-slate-900">
        <table className="w-full min-w-[980px] text-left text-sm">
          <thead className="sticky top-0 border-b border-slate-800 bg-slate-900 text-xs uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-4 py-3">#</th><th className="px-4 py-3">Time</th><th className="px-4 py-3">Agent</th>
              <th className="px-4 py-3">Action</th><th className="px-4 py-3">Decision</th><th className="px-4 py-3">Reason</th>
              <th className="px-4 py-3">Hash</th><th className="px-4 py-3">Previous</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800">
            {rows.length === 0 && (
              <tr><td colSpan={8} className="px-4 py-10 text-center text-slate-500">No entries yet.</td></tr>
            )}
            {rows.map((e) => {
              const broken = integrity.valid === false && integrity.broken_at === e.id;
              return (
                <tr key={e.id} className={broken ? "bg-red-500/15" : ""}>
                  <td className="px-4 py-2 font-mono text-xs text-slate-500">
                    {e.id}{broken && <span className="ml-2 rounded bg-red-500 px-1.5 py-0.5 text-[10px] font-bold text-white">TAMPERED</span>}
                  </td>
                  <td className="px-4 py-2 text-xs text-slate-400">{fmtDateTime(e.created_at)}</td>
                  <td className="px-4 py-2">{nameOf(e.agent_id)}</td>
                  <td className="px-4 py-2 text-slate-300">{e.action}</td>
                  <td className="px-4 py-2"><DecisionBadge decision={e.decision} /></td>
                  <td className="px-4 py-2 font-mono text-xs text-slate-400">{e.reason}</td>
                  <td className="px-4 py-2 font-mono text-xs text-slate-500" title={e.hash}>{shortHash(e.hash)}</td>
                  <td className="px-4 py-2 font-mono text-xs text-slate-600" title={e.prev_hash}>
                    {e.prev_hash === "GENESIS" ? "GENESIS" : shortHash(e.prev_hash)}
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
