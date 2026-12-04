import { useEffect, useState } from "react";
import { useData } from "../data/DataProvider";
import { api, describeError } from "../lib/api";
import { fmtDateTime } from "../lib/format";
import type { IncidentAlert, IncidentAnalysis, IncidentDetail } from "../types";

export function Incidents() {
  const { nameOf } = useData();
  const [alerts, setAlerts] = useState<IncidentAlert[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [incident, setIncident] = useState<IncidentDetail | null>(null);
  const [analysis, setAnalysis] = useState<IncidentAnalysis | null>(null);
  const [loading, setLoading] = useState(true);
  const [analyzing, setAnalyzing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<IncidentAlert[]>("/incidents")
      .then((rows) => { setAlerts(rows); setSelected((current) => current ?? (rows[0] ? String(rows[0].id) : null)); })
      .catch((e) => setError(describeError(e)))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (!selected) { setIncident(null); setAnalysis(null); return; }
    setIncident(null); setAnalysis(null); setError(null);
    api<IncidentDetail>(`/incidents/${selected}`).then(setIncident).catch((e) => setError(describeError(e)));
  }, [selected]);

  const analyze = async () => {
    if (!selected) return;
    setAnalyzing(true); setError(null);
    try { setAnalysis(await api<IncidentAnalysis>(`/incidents/${selected}/analyze`, { method: "POST", body: "{}" })); }
    catch (e) { setError(describeError(e)); }
    finally { setAnalyzing(false); }
  };

  const jumpToEvidence = (id: string) => document.getElementById(`evidence-${id}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
  const alertSummary = (alert: IncidentAlert) => {
    const p = alert.payload ?? {};
    if (typeof p.firewall?.summary === "string") return p.firewall.summary;
    if (typeof p.blocked_count === "number") return `${p.blocked_count} blocked requests were recorded in the alert window.`;
    return alert.reason ?? "Alert recorded";
  };

  return <div className="space-y-5">
    <header>
      <h1 className="text-2xl font-bold">Incident Investigator</h1>
      <p className="text-sm text-slate-400">Recorded database facts and evidence-linked timeline are separate from possible causes.</p>
    </header>
    {error && <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-200">{error}</p>}
    <div className="grid gap-5 xl:grid-cols-[320px_minmax(0,1fr)]">
      <section className="h-fit overflow-hidden rounded-xl border border-slate-800 bg-slate-900">
        <h2 className="border-b border-slate-800 px-4 py-3 font-semibold">Detected incidents</h2>
        {loading ? <p className="p-4 text-sm text-slate-500">Loading incidents…</p>
          : alerts.length === 0 ? <p className="p-4 text-sm text-slate-500">No firewall or repeated-denial alerts recorded yet.</p>
            : <ul className="scroll-panel divide-y divide-slate-800">{alerts.map((alert) => <li key={alert.id}>
              <button onClick={() => setSelected(String(alert.id))} className={`w-full px-4 py-3 text-left hover:bg-slate-800/70 ${selected === String(alert.id) ? "bg-slate-800" : ""}`}>
                <span className="block text-sm font-medium">{alert.reason?.replaceAll("_", " ") ?? "Alert"}</span>
                <span className="mt-1 block truncate text-xs text-slate-400">{alert.agent_id ? nameOf(alert.agent_id) : "Unknown agent"} · {fmtDateTime(alert.created_at)}</span>
                <span className="mt-1 block text-xs text-slate-500">{alert.action} · evidence #{alert.id}</span>
              </button>
            </li>)}</ul>}
      </section>

      <div className="min-w-0 space-y-5">
        {incident && <>
          <section className="rounded-xl border border-slate-800 bg-slate-900 p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="font-semibold">Recorded facts and timeline</h2>
                <p className="mt-1 text-xs text-slate-400">{nameOf(incident.alert.agent_id)} · {fmtDateTime(incident.alert.created_at)} · trigger audit row #{incident.alert.id}</p>
                <p className="mt-2 max-w-3xl text-sm text-slate-300">{alertSummary(incident.alert)}</p>
              </div>
              {incident.alert.agent_id && <a href={`#/agents/${incident.alert.agent_id}`} className="text-xs text-sky-300 hover:underline">View agent</a>}
            </div>
            <p className="mt-4 text-xs text-slate-500">Evidence window: {fmtDateTime(incident.window.from)} — {fmtDateTime(incident.window.to)}</p>
            <div className="scroll-panel mt-3 space-y-2 pr-1">{incident.timeline.map((event) => <article key={event.id} id={`evidence-${event.id}`} className="scroll-mt-8 rounded-lg border border-slate-800 bg-slate-950/60 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-medium">{event.title}</h3>
                <span className="font-mono text-xs text-sky-300">{event.source_table} #{event.source_id}</span>
              </div>
              <p className="mt-1 text-xs text-slate-400">{fmtDateTime(event.occurred_at)} · {event.summary}</p>
              <details className="mt-2 text-xs text-slate-500">
                <summary className="cursor-pointer hover:text-slate-300">View recorded fields</summary>
                <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-all rounded bg-slate-950 p-2">{JSON.stringify(event.recorded, null, 2)}</pre>
              </details>
            </article>)}</div>
          </section>

          <section className="rounded-xl border border-amber-500/30 bg-amber-950/10 p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-semibold text-amber-100">Possible causes · hypotheses</h2>
                <p className="mt-1 text-xs text-amber-200/70">Selecting this sends a bounded evidence summary to Gemini. These unverified hypotheses never affect gateway enforcement.</p>
              </div>
              <button className="rounded-lg border border-slate-700 px-3 py-2 text-sm hover:bg-slate-800 disabled:opacity-50" disabled={analyzing} onClick={analyze}>{analyzing ? "Analyzing…" : "Analyze with Gemini"}</button>
            </div>
            {analysis && <div className="mt-4 space-y-3">
              <p className="rounded-lg bg-slate-950/60 p-3 text-sm text-slate-200"><b>AI summary:</b> {analysis.summary}</p>
              {analysis.hypotheses.length === 0 ? <p className="text-sm text-slate-400">No possible causes could be supported by the available evidence.</p>
                : analysis.hypotheses.map((hypothesis, index) => <article key={index} className="rounded-lg border border-amber-500/20 bg-slate-950/60 p-3">
                  <p className="text-sm text-amber-50"><span className="mr-2 rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] uppercase">Hypothesis · {hypothesis.confidence} confidence</span>{hypothesis.statement}</p>
                  <div className="mt-2 flex flex-wrap gap-2">{hypothesis.evidence_ids.map((evidenceId) => <button key={evidenceId} onClick={() => jumpToEvidence(evidenceId)} className="font-mono text-xs text-sky-300 hover:underline">Evidence {evidenceId}</button>)}</div>
                </article>)}
              <p className="text-[11px] text-slate-500">Generated by {analysis.model} at {fmtDateTime(analysis.generated_at)} · {analysis.label}</p>
            </div>}
          </section>
        </>}
        {!incident && !loading && alerts.length > 0 && !error && <p className="rounded-xl border border-slate-800 bg-slate-900 p-8 text-center text-sm text-slate-500">Loading incident evidence…</p>}
      </div>
    </div>
  </div>;
}
