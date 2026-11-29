const STYLES = {
  allowed: "bg-emerald-500/15 text-emerald-300 ring-emerald-500/30",
  blocked: "bg-red-500/15 text-red-300 ring-red-500/30",
  pending: "bg-amber-500/15 text-amber-300 ring-amber-500/30",
} as const;

export function DecisionBadge({ decision }: { decision: keyof typeof STYLES | string }) {
  const style = STYLES[decision as keyof typeof STYLES] ?? "bg-slate-500/15 text-slate-300 ring-slate-500/30";
  return (
    <span className={`inline-flex w-[76px] justify-center rounded-md px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide ring-1 ${style}`}>
      {decision}
    </span>
  );
}

export function StatusBadge({ status }: { status: string }) {
  const style =
    status === "active" || status === "approved" ? STYLES.allowed
    : status === "revoked" || status === "denied" ? STYLES.blocked
    : status === "pending" || status === "processing" || status === "pending_approval" ? STYLES.pending
    : "bg-slate-500/15 text-slate-300 ring-slate-500/30";
  return (
    <span className={`inline-flex rounded-md px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide ring-1 ${style}`}>
      {status.replace("_", " ")}
    </span>
  );
}
