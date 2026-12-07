import { useEffect, useMemo, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import Layout from "./components/Layout";
import { SettingsProvider, ToastProvider } from "./context/AppContext";
import { DataProvider, useData } from "./context/DataContext";
import { TimerProvider } from "./context/TimerContext";
import { LocalRepo, SupabaseRepo, type Repo } from "./lib/store";
import { supabase } from "./lib/supabase";
import Dashboard from "./pages/Dashboard";
import Generate from "./pages/Generate";
import Habits from "./pages/Habits";
import Login from "./pages/Login";
import Notes from "./pages/Notes";
import Settings from "./pages/Settings";
import Study from "./pages/Study";
import Tasks from "./pages/Tasks";

function Loaded() {
  const { status, error, reload } = useData();
  if (status === "loading") {
    return (
      <div className="center-screen">
        <div className="spinner" aria-label="Loading" />
      </div>
    );
  }
  if (status === "error") {
    return (
      <div className="center-screen">
        <div className="card narrow">
          <h1>Couldn't load your data</h1>
          <p className="text-danger">{error}</p>
          <button className="btn btn-primary" onClick={() => void reload()}>
            Try again
          </button>
        </div>
      </div>
    );
  }
  return (
    <TimerProvider>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<Generate />} />
          <Route path="dashboard" element={<Dashboard />} />
          <Route path="tasks" element={<Tasks />} />
          <Route path="study" element={<Study />} />
          <Route path="habits" element={<Habits />} />
          <Route path="notes" element={<Notes />} />
          <Route path="settings" element={<Settings />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </TimerProvider>
  );
}

export function AppRoutes({ repo }: { repo: Repo }) {
  return (
    <SettingsProvider>
      <ToastProvider>
        <DataProvider repo={repo}>
          <Loaded />
        </DataProvider>
      </ToastProvider>
    </SettingsProvider>
  );
}

function SupabaseGate() {
  const client = supabase!;
  const [session, setSession] = useState<Session | null | undefined>(undefined);

  useEffect(() => {
    let alive = true;
    client.auth.getSession().then(({ data }) => alive && setSession(data.session));
    const { data } = client.auth.onAuthStateChange((_event, s) => setSession(s));
    return () => {
      alive = false;
      data.subscription.unsubscribe();
    };
  }, [client]);

  const userId = session?.user.id;
  // New repo per user so one account's data never shows under another.
  const repo = useMemo(() => (userId ? new SupabaseRepo(client) : null), [client, userId]);

  if (session === undefined) {
    return (
      <div className="center-screen">
        <div className="spinner" aria-label="Loading" />
      </div>
    );
  }
  if (!session || !repo) return <Login client={client} />;
  return <AppRoutes key={userId} repo={repo} />;
}

const localRepo = new LocalRepo();

export default function App() {
  return <BrowserRouter>{supabase ? <SupabaseGate /> : <AppRoutes repo={localRepo} />}</BrowserRouter>;
}
