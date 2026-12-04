import { useData } from "../data/DataProvider";
import { formatINR, istDayStart } from "../lib/format";
import { BudgetMeter } from "../components/BudgetMeter";
import { FeedList } from "../components/FeedRow";
import { IntegrityBadge } from "../components/IntegrityBadge";
import { StatCard } from "../components/StatCard";
import { StatusBadge } from "../components/DecisionBadge";

export function Overview() {
  const { events, agents, spent, approvals, nameOf } = useData();
  const since = istDayStart().getTime();
  // Count only agent requests (not lifecycle events like registrations)
  const gateway = events.filter((e) =>
    new Date(e.created_at).getTime() >= since &&
    ["purchase", "search_products", "check_budget", "list_tickets", "read_ticket", "create_ticket", "restart_service"]
      .includes(e.action));
  const count = (d: string) => gateway.filter((e) => e.decision === d).length;
  const totalSpent = Object.values(spent).reduce((n, v) => n + v, 0);
  const pending = approvals.filter((a) => a.status === "pending").length;
  const recentAlert = events.find((e) => ["alert", "firewall_alert"].includes(e.action) &&
    Date.now() - new Date(e.created_at).getTime() <= 10 * 60 * 1000);

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Overview</h1>
          <p className="text-sm text-slate-400">Agent requests today (Indian time) and current spend</p>
        </div>
        <IntegrityBadge />
      </div>

      {recentAlert && <div role="alert" className="rounded-xl border border-red-500/50 bg-red-950/60 p-4 text-sm text-red-100">
        <p className="font-semibold">{recentAlert.action === "firewall_alert" ? "Agent Firewall alert" : "Repeated denials detected"}</p>
        <p className="mt-1 text-red-200">{nameOf(recentAlert.agent_id)} · {String((recentAlert.payload?.firewall as any)?.summary
          ?? `${Number(recentAlert.payload?.blocked_count ?? 3)} blocked requests within one minute.`)}</p>
        <a href="#/incidents" className="mt-2 inline-block text-xs text-sky-300 hover:underline">Investigate alert</a>
      </div>}

      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <StatCard label="Active agents" value={agents.filter((a) => a.status === "active").length}
          hint={`${agents.length} registered`} />
        <StatCard label="Allowed today" value={count("allowed")} tone="green" />
        <StatCard label="Blocked today" value={count("blocked")} tone="red" />
        <StatCard label="Awaiting approval" value={pending} tone="amber" />
        <StatCard label="Spent today" value={formatINR(totalSpent)} />
      </section>

      <section>
        <h2 className="mb-3 text-lg font-semibold">Agents</h2>
        {agents.length === 0 ? (
          <p className="text-sm text-slate-500">No agents yet. Register one on the Agents page.</p>
        ) : (
          <div className="scroll-panel grid gap-4 pr-1 md:grid-cols-2">
            {agents.map((a) => (
              <a key={a.id} href={`#/agents/${a.id}`}
                className="rounded-xl border border-slate-800 bg-slate-900 p-4 hover:border-slate-600">
                <div className="mb-3 flex items-center justify-between">
                  <span className="font-medium">{a.name}</span>
                  <StatusBadge status={a.status} />
                </div>
                {a.policy
                  ? <BudgetMeter spent={spent[a.id] ?? 0} budget={a.policy.daily_budget} />
                  : <p className="text-xs text-slate-500">No policy</p>}
              </a>
            ))}
          </div>
        )}
      </section>

      <section>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-lg font-semibold">Recent activity</h2>
          <a href="#/activity" className="text-sm text-sky-400 hover:underline">View all</a>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-900">
          <FeedList rows={events.slice(0, 8)} nameOf={nameOf} empty="No activity yet. Run the agent or npm run try-gateway." />
        </div>
      </section>
    </div>
  );
}
