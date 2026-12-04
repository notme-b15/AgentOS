import {
  createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode,
} from "react";
import { supabase } from "../lib/supabase";
import { api, describeError } from "../lib/api";
import { istDayStart } from "../lib/format";
import type { AgentView, ApprovalRow, AuditRow, Integrity } from "../types";

interface DataState {
  events: AuditRow[];                 // newest first
  agents: AgentView[];
  spent: Record<string, number>;      // agent id -> approved spend today (paise)
  approvals: ApprovalRow[];
  live: boolean;                      // Realtime connected (otherwise we poll)
  version: number;                    // bumps on every refresh, for dependent effects
  error: string | null;
  loading: boolean;
  integrity: Integrity;
  verify: () => Promise<void>;
  nameOf: (id: string | null) => string;
}

export const DataContext = createContext<DataState | null>(null);
export const useData = () => {
  const v = useContext(DataContext);
  if (!v) throw new Error("DataProvider is missing");
  return v;
};

const MAX_EVENTS = 500;
function merge(incoming: AuditRow[], prev: AuditRow[]): AuditRow[] {
  const byId = new Map<number, AuditRow>();
  for (const r of prev) byId.set(r.id, r);
  for (const r of incoming) byId.set(r.id, r);
  return [...byId.values()].sort((a, b) => b.id - a.id).slice(0, MAX_EVENTS);
}

export function DataProvider({ children, organizationId }: { children: ReactNode; organizationId: string }) {
  const [events, setEvents] = useState<AuditRow[]>([]);
  const [agents, setAgents] = useState<AgentView[]>([]);
  const [spent, setSpent] = useState<Record<string, number>>({});
  const [approvals, setApprovals] = useState<ApprovalRow[]>([]);
  const [live, setLive] = useState(false);
  const [version, setVersion] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [integrity, setIntegrity] = useState<Integrity>({ valid: null, broken_at: null, checking: false });
  const liveRef = useRef(false);

  const loadEvents = useCallback(async () => {
    const { data, error } = await supabase
      .from("audit_log").select("*").eq("organization_id", organizationId).order("id", { ascending: false }).limit(300);
    if (error) return setError(`audit_log: ${error.message}`);
    setEvents((prev) => merge(data as AuditRow[], prev));
  }, [organizationId]);

  const loadRest = useCallback(async () => {
    const [a, t, ap] = await Promise.all([
      supabase.from("agents").select("*, policies(*)").eq("organization_id", organizationId).order("created_at", { ascending: false }),
      supabase.from("transactions").select("agent_id, amount")
        .eq("organization_id", organizationId).eq("status", "approved").gte("created_at", istDayStart().toISOString()),
      supabase.from("approvals").select("*").eq("organization_id", organizationId).order("created_at", { ascending: false }).limit(100),
    ]);
    const firstError = a.error ?? t.error ?? ap.error;
    if (firstError) {
      setError(firstError.message);
      setLoading(false);
      return;
    }
    setError(null);
    setAgents((a.data ?? []).map((r: any) => {
      const { policies, ...agent } = r;
      return { ...agent, policy: Array.isArray(policies) ? policies[0] ?? null : policies ?? null };
    }));
    const sums: Record<string, number> = {};
    for (const r of t.data ?? []) sums[r.agent_id] = (sums[r.agent_id] ?? 0) + r.amount;
    setSpent(sums);
    setApprovals((ap.data ?? []) as ApprovalRow[]);
    setVersion((v) => v + 1);
    setLoading(false);
  }, [organizationId]);

  const verify = useCallback(async () => {
    setIntegrity((i) => ({ ...i, checking: true }));
    try {
      const r = await api<{ valid: boolean; broken_at: number | null }>("/audit/verify");
      setIntegrity({ valid: r.valid, broken_at: r.broken_at, checking: false });
    } catch (e) {
      setIntegrity({ valid: null, broken_at: null, checking: false, error: describeError(e) });
    }
  }, [organizationId]);

  useEffect(() => {
    let refreshTimer: ReturnType<typeof setTimeout> | undefined;
    let verifyTimer: ReturnType<typeof setTimeout> | undefined;
    const scheduleRefresh = () => { clearTimeout(refreshTimer); refreshTimer = setTimeout(loadRest, 300); };
    const scheduleVerify = () => { clearTimeout(verifyTimer); verifyTimer = setTimeout(verify, 1500); };

    loadEvents();
    loadRest();
    verify();

    const channel = supabase
      .channel(`agentos-live-${organizationId}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "audit_log", filter: `organization_id=eq.${organizationId}` }, (p) => {
        setEvents((prev) => merge([p.new as AuditRow], prev));
        scheduleRefresh();
        scheduleVerify();
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "approvals", filter: `organization_id=eq.${organizationId}` }, scheduleRefresh)
      .subscribe((status) => {
        liveRef.current = status === "SUBSCRIBED";
        setLive(liveRef.current);
      });

    // Fallback: if Realtime is not connected, poll so the page still moves
    const poll = setInterval(() => { if (!liveRef.current) { loadEvents(); } }, 5000);
    const slow = setInterval(loadRest, 20000);

    return () => {
      clearTimeout(refreshTimer); clearTimeout(verifyTimer);
      clearInterval(poll); clearInterval(slow);
      supabase.removeChannel(channel);
    };
  }, [loadEvents, loadRest, verify, organizationId]);

  const nameOf = useCallback(
    (id: string | null) => (id ? agents.find((a) => a.id === id)?.name ?? id : "unknown caller"),
    [agents]
  );

  return (
    <DataContext.Provider value={{ events, agents, spent, approvals, live, version, error, loading, integrity, verify, nameOf }}>
      {children}
    </DataContext.Provider>
  );
}
