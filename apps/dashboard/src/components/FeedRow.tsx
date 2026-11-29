import { DENIAL_REASONS } from "@agentos/shared";
import { fmtTime, formatINR } from "../lib/format";
import type { AuditRow } from "../types";
import { DecisionBadge } from "./DecisionBadge";

const ACTION_LABEL: Record<string, string> = {
  purchase: "purchase",
  search_products: "searched products",
  check_budget: "checked budget",
  agent_registered: "was registered",
  policy_updated: "had its policy updated",
  passport_rotated: "got a new passport",
  agent_revoked: "was revoked",
  alert: "triggered a repeated-denials alert",
};

export function FeedRow({ e, name }: { e: AuditRow; name: string }) {
  const p = (e.payload ?? {}) as Record<string, any>;
  const fresh = Date.now() - new Date(e.created_at).getTime() < 4000;
  const reasonText = e.reason && e.reason !== "ok"
    ? (DENIAL_REASONS as Record<string, string>)[e.reason] ?? e.reason
    : null;
  return (
    <li className={`grid grid-cols-[72px_84px_1fr_auto] items-start gap-3 px-4 py-3 ${fresh ? "flash-in" : ""}`}>
      <span className="pt-0.5 font-mono text-xs text-slate-500">{fmtTime(e.created_at)}</span>
      <DecisionBadge decision={e.decision} />
      <div className="min-w-0">
        <p className="truncate text-sm">
          <span className="font-medium">{name}</span>{" "}
          <span className="text-slate-400">{ACTION_LABEL[e.action] ?? e.action}</span>
          {p.product_id && (
            <span className="text-slate-500"> · {p.product_id}{p.qty > 1 ? ` ×${p.qty}` : ""}</span>
          )}
        </p>
        {(p.detail || reasonText) && (
          <p className="truncate text-xs text-slate-500">
            <code className="mr-1 text-slate-400">{e.reason}</code>
            {p.detail ?? reasonText}
          </p>
        )}
      </div>
      <span className="text-right text-sm tabular-nums text-slate-300">
        {typeof p.amount === "number" ? formatINR(p.amount) : ""}
      </span>
    </li>
  );
}

export function FeedList({ rows, nameOf, empty }: {
  rows: AuditRow[]; nameOf: (id: string | null) => string; empty: string;
}) {
  if (rows.length === 0) return <p className="px-4 py-10 text-center text-sm text-slate-500">{empty}</p>;
  return (
    <ul className="divide-y divide-slate-800">
      {rows.map((e) => <FeedRow key={e.id} e={e} name={nameOf(e.agent_id)} />)}
    </ul>
  );
}
