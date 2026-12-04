import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useData } from "../data/DataProvider";
import { api, describeError } from "../lib/api";
import { fmtDateTime } from "../lib/format";
import type { DelegationView, NetworkSpecialist } from "../types";

const categories = [["stationery", "Stationery"], ["computer_accessories", "Computer accessories"], ["computers", "Computers"], ["furniture", "Furniture"]];

export function Network() {
  const { agents } = useData();
  const available = useMemo(() => agents.filter((a) => a.status === "active" && a.policy?.scopes.includes("purchase")), [agents]);
  const [profiles, setProfiles] = useState<NetworkSpecialist[]>([]);
  const [delegations, setDelegations] = useState<DelegationView[]>([]);
  const [agentId, setAgentId] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [category, setCategory] = useState("computer_accessories");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const refresh = async () => {
    try {
      const [p, d] = await Promise.all([api<NetworkSpecialist[]>("/network/specialists"), api<DelegationView[]>("/network/delegations")]);
      setProfiles(p); setDelegations(d);
    } catch (e) { setError(describeError(e)); }
    finally { setLoading(false); }
  };
  useEffect(() => { void refresh(); }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setError(null); setMessage(null);
    try {
      await api("/network/specialists", { method: "POST", body: JSON.stringify({ agent_id: agentId, display_name: displayName.trim(), category, description: description.trim() }) });
      setMessage(`${displayName.trim()} added to your private network.`); setDisplayName(""); setDescription(""); await refresh();
    } catch (e) { setError(describeError(e)); }
    finally { setBusy(false); }
  };

  const remove = async (profile: NetworkSpecialist) => {
    if (!window.confirm(`Remove ${profile.display_name} and revoke its active delegations?`)) return;
    setBusy(true); setError(null);
    try { await api(`/network/specialists/${profile.agent_id}`, { method: "DELETE" }); setMessage("Specialist removed; active delegations revoked."); await refresh(); }
    catch (e) { setError(describeError(e)); } finally { setBusy(false); }
  };
  const revoke = async (item: DelegationView) => {
    if (!window.confirm(`Revoke delegation to ${item.specialist_name ?? item.specialist_agent_id}?`)) return;
    setBusy(true); setError(null);
    try { await api(`/network/delegations/${item.id}`, { method: "DELETE" }); setMessage("Delegated passport revoked."); await refresh(); }
    catch (e) { setError(describeError(e)); } finally { setBusy(false); }
  };

  const box = "rounded-xl border border-slate-800 bg-slate-900 p-5";
  const field = "mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm";
  return <div className="space-y-6">
    <header><h1 className="text-2xl font-bold">Private agent network</h1><p className="text-sm text-slate-400">Only agents owned by you can discover these owner-verified shopping specialists.</p></header>
    {error && <p role="alert" className="rounded-lg bg-red-950 p-3 text-sm text-red-200">{error}</p>}
    {message && <p role="status" className="rounded-lg bg-emerald-950 p-3 text-sm text-emerald-200">{message}</p>}
    <form onSubmit={submit} className={`${box} grid gap-4 sm:grid-cols-2`}>
      <h2 className="font-semibold sm:col-span-2">Verify a specialist</h2>
      <label className="text-sm text-slate-300 sm:col-span-2">Agent with purchase permission
        <select required value={agentId} onChange={(e) => { const id = e.target.value; setAgentId(id); setDisplayName(available.find((a) => a.id === id)?.name ?? ""); }} className={field}>
          <option value="">Choose an agent…</option>{available.map((a) => <option key={a.id} value={a.id}>{a.name} · {a.id}</option>)}
        </select>
      </label>
      <label className="text-sm text-slate-300">Display name<input required maxLength={80} value={displayName} onChange={(e) => setDisplayName(e.target.value)} className={field} /></label>
      <label className="text-sm text-slate-300">Category<select value={category} onChange={(e) => setCategory(e.target.value)} className={field}>{categories.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
      <label className="text-sm text-slate-300 sm:col-span-2">Specialty description<textarea required minLength={10} maxLength={400} rows={3} value={description} onChange={(e) => setDescription(e.target.value)} className={field} /></label>
      <button disabled={busy || !agentId || description.trim().length < 10} className="w-fit rounded-lg bg-sky-600 px-4 py-2 text-sm disabled:opacity-50">{busy ? "Saving…" : "Verify and add"}</button>
    </form>
    <section className={box}><h2 className="mb-3 font-semibold">Verified specialists</h2>
      {loading ? <p className="text-sm text-slate-500">Loading…</p> : profiles.length === 0 ? <p className="text-sm text-slate-500">No specialists registered.</p> : <ul className="scroll-panel divide-y divide-slate-800">{profiles.map((p) => <li key={p.agent_id} className="flex flex-wrap justify-between gap-3 py-3">
        <div><p className="font-medium">{p.display_name} <span className="text-xs text-emerald-300">owner verified</span></p><p className="font-mono text-xs text-slate-500">{p.agent_id} · {p.category.replaceAll("_", " ")} · {fmtDateTime(p.verified_at)}</p><p className="mt-1 text-sm text-slate-400">{p.description}</p></div>
        <button disabled={busy} onClick={() => void remove(p)} className="text-xs text-red-300 hover:underline">Remove</button>
      </li>)}</ul>}
    </section>
    <section className={box}><h2 className="mb-3 font-semibold">Delegations</h2>
      {loading ? <p className="text-sm text-slate-500">Loading…</p> : delegations.length === 0 ? <p className="text-sm text-slate-500">No delegated tasks yet.</p> : <ul className="scroll-panel divide-y divide-slate-800">{delegations.map((d) => <li key={d.id} className="flex flex-wrap justify-between gap-3 py-3">
        <div><p>{d.parent_name ?? d.parent_agent_id} → {d.specialist_name ?? d.specialist_agent_id} <span className="text-xs text-slate-400">({d.status})</span></p><p className="mt-1 text-sm text-slate-300">{d.task}</p><p className="text-xs text-slate-400">{d.category.replaceAll("_", " ")} · {d.max_quantity} items · ₹{(d.budget / 100).toLocaleString("en-IN")} · {d.scopes.join(", ")}</p><p className="font-mono text-xs text-slate-500">mission {d.mission_id} · expires {fmtDateTime(d.expires_at)}</p></div>
        {d.status === "active" && <button disabled={busy} onClick={() => void revoke(d)} className="text-xs text-red-300 hover:underline">Revoke</button>}
      </li>)}</ul>}
    </section>
  </div>;
}
