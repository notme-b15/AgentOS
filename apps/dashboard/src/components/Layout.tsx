import { useData } from "../data/DataProvider";
import { supabase } from "../lib/supabase";
import { useHashRoute } from "../lib/useHashRoute";
import { Activity } from "../pages/Activity";
import { AgentDetail } from "../pages/AgentDetail";
import { Agents } from "../pages/Agents";
import { Approvals } from "../pages/Approvals";
import { AuditLog } from "../pages/AuditLog";
import { Overview } from "../pages/Overview";
import { Incidents } from "../pages/Incidents";
import { Network } from "../pages/Network";
import { Assistant } from "../pages/Assistant";

const NAV = [
  { id: "overview", label: "Overview" },
  { id: "assistant", label: "Agent assistant" },
  { id: "agents", label: "Agents" },
  { id: "activity", label: "Live activity" },
  { id: "approvals", label: "Approvals" },
  { id: "audit", label: "Audit log" },
  { id: "incidents", label: "Incidents" },
  { id: "network", label: "Trust network" },
];

export function Layout({ email, organizations, organizationId, onOrganizationChange }: {
  email: string;
  organizations: Array<{ id: string; name: string; role: string }>;
  organizationId: string;
  onOrganizationChange: (id: string) => void;
}) {
  const { page, param } = useHashRoute();
  const { live, error, approvals, loading } = useData();
  const pending = approvals.filter((a) => a.status === "pending").length;

  return (
    <div className="flex min-h-screen">
      <aside className="hidden w-56 shrink-0 flex-col border-r border-slate-800 bg-slate-900/60 p-4 md:flex">
        <p className="text-xl font-bold">AgentOS</p>
        <p className="mb-6 text-xs text-slate-500">trust layer for agents</p>
        {organizations.length > 1 && <label className="mb-4 block text-xs text-slate-400">
          Workspace
          <select value={organizationId} onChange={(event) => onOrganizationChange(event.target.value)}
            className="mt-1 w-full rounded border border-slate-700 bg-slate-950 p-2 text-white">
            {organizations.map((organization) => <option key={organization.id} value={organization.id}>{organization.name} · {organization.role}</option>)}
          </select>
        </label>}
        <nav className="space-y-1">
          {NAV.map((n) => (
            <a key={n.id} href={`#/${n.id}`}
              className={`flex items-center justify-between rounded-lg px-3 py-2 text-sm ${
                page === n.id ? "bg-slate-800 text-white" : "text-slate-400 hover:bg-slate-800/60"}`}>
              {n.label}
              {n.id === "approvals" && pending > 0 && (
                <span className="rounded-full bg-amber-500 px-2 text-xs font-semibold text-slate-950">{pending}</span>
              )}
            </a>
          ))}
        </nav>
        <div className="mt-auto space-y-2 pt-6 text-xs text-slate-500">
          <p className="flex items-center gap-2">
            <span className={`h-2 w-2 rounded-full ${live ? "bg-emerald-400" : "bg-slate-600"}`} />
            {live ? "Live" : "Polling"}
          </p>
          <p className="truncate" title={email}>{email}</p>
          <button onClick={() => supabase.auth.signOut()} className="text-sky-400 hover:underline">Sign out</button>
        </div>
      </aside>

      <main className="min-w-0 flex-1 p-6 lg:p-8">
        <nav className="mb-6 flex gap-2 overflow-x-auto md:hidden">
          {NAV.map((n) => (
            <a key={n.id} href={`#/${n.id}`}
              className={`whitespace-nowrap rounded-lg px-3 py-1.5 text-sm ${page === n.id ? "bg-slate-800" : "text-slate-400"}`}>
              {n.label}
            </a>
          ))}
        </nav>
        {error && (
          <div className="mb-6 rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-sm text-red-200">
            Could not load data: {error}. If this says "permission denied", run the grant block from db/004 in the SQL Editor.
          </div>
        )}
        {loading ? <p role="status" className="py-16 text-center text-slate-400">Loading dashboard data…</p> : <>
          {page === "overview" && <Overview />}
          <div className={page === "assistant" ? "" : "hidden"} aria-hidden={page !== "assistant"}>
            <Assistant owner={email} />
          </div>
          {page === "agents" && (param ? <AgentDetail id={param} /> : <Agents />)}
          {page === "activity" && <Activity />}
          {page === "approvals" && <Approvals />}
          {page === "audit" && <AuditLog />}
          {page === "incidents" && <Incidents />}
          {page === "network" && <Network />}
        </>}
      </main>
    </div>
  );
}
