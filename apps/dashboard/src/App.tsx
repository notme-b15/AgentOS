import { Layout } from "./components/Layout";
import { DataProvider } from "./data/DataProvider";
import { useSession } from "./lib/useSession";
import { Login } from "./pages/Login";

export default function App() {
  const { session, loading } = useSession();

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
  return (
    <DataProvider>
      <Layout email={session.user.email ?? "signed in"} />
    </DataProvider>
  );
}
