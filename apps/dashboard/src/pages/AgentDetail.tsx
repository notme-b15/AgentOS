import { useEffect, useState } from "react";
import { useData } from "../data/DataProvider";
import { supabase } from "../lib/supabase";
import { fmtDateTime, fmtTime, formatINR } from "../lib/format";
import { BudgetMeter } from "../components/BudgetMeter";
import { FeedList } from "../components/FeedRow";
import { StatusBadge } from "../components/DecisionBadge";
import type { TxRow } from "../types";

export function AgentDetail({ id }: { id: string }) {
  const { agents, spent, events, nameOf, version } = useData();
  const agent = agents.find((a) => a.id === id);
  const [txs, setTxs] = useState<TxRow[]>([]);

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
  const mine = events.filter((e) => e.agent_id === id).slice(0, 25);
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
            <ul className="divide-y divide-slate-800">
              {txs.map((t) => (
                <li key={t.id} className="flex items-center justify-between py-2 text-sm">
                  <span className="font-mono text-xs text-slate-500">{fmtTime(t.created_at)}</span>
                  <span className="flex-1 px-3 text-slate-300">{t.merchant ?? "—"}</span>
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
    </div>
  );
}
