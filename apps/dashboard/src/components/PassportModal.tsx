import { useState } from "react";
import { fmtDateTime } from "../lib/format";
import type { RegisterResult } from "../types";

export function PassportModal({ result, onClose }: { result: RegisterResult; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(result.passport).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
      <div className="w-full max-w-2xl rounded-xl border border-slate-700 bg-slate-900 p-6 shadow-2xl">
        <h2 className="text-lg font-semibold">Passport issued for {result.agent.name}</h2>
        <p className="mt-1 text-sm text-slate-400">
          Agent <code className="text-slate-300">{result.agent.id}</code> · expires {fmtDateTime(result.expires_at)}
        </p>
        {result.mission && <div className="mt-3 rounded-lg border border-sky-500/30 bg-sky-500/10 p-3 text-sm text-sky-100">
          <p className="font-medium">Task passport: {result.mission.task}</p>
          <p className="mt-1 text-xs text-sky-200">Category {result.mission.category.replaceAll("_", " ")} · max quantity {result.mission.max_quantity} · budget {(result.mission.budget / 100).toLocaleString("en-IN")} rupees</p>
        </div>}
        <div className="mt-4 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-200">
          This passport is shown <b>once</b> and is never stored. Copy it now. Anyone who holds it can act as this
          agent until it expires or you revoke the agent.
        </div>
        <textarea readOnly value={result.passport} rows={5}
          className="mt-4 w-full resize-none break-all rounded-lg border border-slate-700 bg-slate-950 p-3 font-mono text-xs text-slate-300" />
        <p className="mt-2 text-xs text-slate-500">
          Use it as <code>AGENT_PASSPORT=…</code> in <code>.env</code> to run the agent as this identity.
        </p>
        <div className="mt-5 flex justify-end gap-2">
          <button onClick={copy} className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-medium hover:bg-sky-500">
            {copied ? "Copied" : "Copy passport"}
          </button>
          <button onClick={onClose} className="rounded-lg border border-slate-700 px-4 py-2 text-sm hover:bg-slate-800">
            I have saved it
          </button>
        </div>
      </div>
    </div>
  );
}
