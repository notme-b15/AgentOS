import { useData } from "../data/DataProvider";

export function IntegrityBadge() {
  const { integrity, verify } = useData();
  const { valid, broken_at, checking, error } = integrity;
  const tone =
    valid === true ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
    : valid === false ? "border-red-500/40 bg-red-500/10 text-red-300"
    : "border-slate-700 bg-slate-800/60 text-slate-400";
  const text = checking ? "Verifying hash chain…"
    : valid === true ? "Audit chain intact"
    : valid === false ? `Tampering detected at entry #${broken_at}`
    : error ? "Could not verify" : "Not verified yet";
  return (
    <div className={`flex items-center gap-3 rounded-lg border px-3 py-2 text-sm ${tone}`} title={error}>
      <span className="font-medium">{text}</span>
      <button onClick={verify} disabled={checking}
        className="rounded-md bg-slate-100/10 px-2 py-0.5 text-xs text-slate-200 hover:bg-slate-100/20 disabled:opacity-50">
        Verify now
      </button>
    </div>
  );
}
