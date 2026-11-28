export function StatCard({ label, value, tone = "slate", hint }: {
  label: string; value: string | number; tone?: "slate" | "green" | "red" | "amber"; hint?: string;
}) {
  const color = { slate: "text-slate-100", green: "text-emerald-300", red: "text-red-300", amber: "text-amber-300" }[tone];
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900 p-4">
      <p className="text-xs uppercase tracking-wide text-slate-500">{label}</p>
      <p className={`mt-1 text-2xl font-semibold tabular-nums ${color}`}>{value}</p>
      {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
    </div>
  );
}
