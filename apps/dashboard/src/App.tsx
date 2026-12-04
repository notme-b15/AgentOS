import { useEffect, useState } from "react";
import { Layout } from "./components/Layout";
import { DataProvider } from "./data/DataProvider";
import { useSession } from "./lib/useSession";
import { api, describeError } from "./lib/api";
import { Login } from "./pages/Login";

export default function App() {
  const { session, loading } = useSession();
  const [workspaces, setWorkspaces] = useState<Array<{ id: string; name: string; role: string }>>([]);
  const [organizationId, setOrganizationId] = useState("");
  const [workspaceError, setWorkspaceError] = useState("");
  const [workspaceLoading, setWorkspaceLoading] = useState(false);

  useEffect(() => {
    if (!session) {
      setWorkspaces([]);
      setOrganizationId("");
      setWorkspaceLoading(false);
      return;
    }
    let live = true;
    setWorkspaceLoading(true);
    const key = `agentos:workspace:${session.user.id}`;
    api<Array<{ id: string; name: string; role: string; current: boolean }>>("/organizations", {
      headers: { "x-agentos-organization-id": "" },
    }).then((rows) => {
      if (!live) return;
      setWorkspaces(rows);
      const saved = localStorage.getItem(key);
      const selected = rows.find((row) => row.id === saved) ?? rows.find((row) => row.current) ?? rows[0];
      if (selected) {
        localStorage.setItem(key, selected.id);
        setOrganizationId(selected.id);
      }
      setWorkspaceError("");
    }).catch((error) => {
      if (live) setWorkspaceError(describeError(error));
    }).finally(() => { if (live) setWorkspaceLoading(false); });
    return () => { live = false; };
  }, [session?.user.id]);

  if (!import.meta.env.VITE_SUPABASE_URL || !import.meta.env.VITE_SUPABASE_ANON_KEY) {
    return (
      <main className="mx-auto max-w-xl p-10">
        <h1 className="text-xl font-bold">Dashboard is not configured</h1>
        <p className="mt-2 text-slate-400">
          Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in the root .env, then restart npm run dev.
        </p>
      </main>
    );
  }
  if (loading) return <main className="p-10 text-slate-400">Loading…</main>;
  if (!session) return <Login />;
  if (workspaceLoading || (!organizationId && !workspaceError)) return <main className="p-10 text-slate-400">Preparing workspace…</main>;
  if (workspaceError) return <main role="alert" className="mx-auto max-w-xl p-10 text-red-200">Workspace setup failed: {workspaceError}. Run `npm run db:setup` from the project root, then reload.</main>;
  const selectWorkspace = (id: string) => {
    localStorage.setItem(`agentos:workspace:${session.user.id}`, id);
    setOrganizationId(id);
  };
  return (
    <DataProvider key={organizationId} organizationId={organizationId}>
      <Layout email={session.user.email ?? "signed in"} organizations={workspaces}
        organizationId={organizationId} onOrganizationChange={selectWorkspace} />
    </DataProvider>
  );
}
