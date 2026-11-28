import { useState } from "react";
import { useData } from "../data/DataProvider";
import { FeedList } from "../components/FeedRow";

const FILTERS = ["all", "allowed", "blocked", "pending"] as const;

export function Activity() {
  const { events, agents, nameOf, live } = useData();
  const [decision, setDecision] = useState<(typeof FILTERS)[number]>("all");
  const [agentId, setAgentId] = useState("");

  const rows = events
    .filter((e) => decision === "all" || e.decision === decision)
    .filter((e) => !agentId || e.agent_id === agentId)
    .slice(0, 200);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Live activity</h1>
          <p className="text-sm text-slate-400">
            Every decision the gateway makes, as it happens{live ? "" : " (Realtime off: refreshing every few seconds)"}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <div className="flex overflow-hidden rounded-lg border border-slate-700">
            {FILTERS.map((f) => (
              <button key={f} onClick={() => setDecision(f)}
                className={`px-3 py-1.5 text-sm capitalize ${decision === f ? "bg-slate-700" : "hover:bg-slate-800"}`}>
                {f}
              </button>
            ))}
          </div>
          <select value={agentId} onChange={(e) => setAgentId(e.target.value)}
            className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-sm">
            <option value="">All agents</option>
            {agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </div>
      </div>
      <div className="rounded-xl border border-slate-800 bg-slate-900">
        <FeedList rows={rows} nameOf={nameOf} empty="Nothing matches. Run the agent or npm run try-gateway." />
      </div>
    </div>
  );
}
