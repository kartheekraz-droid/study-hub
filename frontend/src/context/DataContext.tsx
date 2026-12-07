import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Repo } from "../lib/store";
import { TABLE_NAMES, type NewRow, type TableName, type Tables } from "../lib/types";

type DataState = { [K in TableName]: Tables[K][] };

const EMPTY: DataState = { tasks: [], study_sessions: [], habits: [], habit_logs: [], notes: [], documents: [] };

interface DataApi {
  data: DataState;
  status: "loading" | "ready" | "error";
  error: string | null;
  mode: Repo["mode"];
  reload: () => Promise<void>;
  insert: <K extends TableName>(table: K, row: NewRow<Tables[K]> & { id?: string; created_at?: string }) => Promise<Tables[K]>;
  update: <K extends TableName>(table: K, id: string, patch: Partial<NewRow<Tables[K]>>) => Promise<Tables[K]>;
  remove: (table: TableName, id: string) => Promise<void>;
}

const Ctx = createContext<DataApi | null>(null);

export function DataProvider({ repo, children }: { repo: Repo; children: ReactNode }) {
  const [data, setData] = useState<DataState>(EMPTY);
  const [status, setStatus] = useState<DataApi["status"]>("loading");
  const [error, setError] = useState<string | null>(null);
  const loadSeq = useRef(0);

  const reload = useCallback(async () => {
    const seq = ++loadSeq.current;
    try {
      const lists = await Promise.all(TABLE_NAMES.map((t) => repo.list(t)));
      if (seq !== loadSeq.current) return; // a newer load finished first
      const next = { ...EMPTY } as Record<TableName, unknown[]>;
      TABLE_NAMES.forEach((t, i) => (next[t] = lists[i] ?? []));
      setData(next as DataState);
      setStatus("ready");
      setError(null);
    } catch (e) {
      if (seq !== loadSeq.current) return;
      setError(e instanceof Error ? e.message : String(e));
      setStatus((s) => (s === "ready" ? "ready" : "error"));
    }
  }, [repo]);

  useEffect(() => {
    void reload();
    if (repo.mode !== "supabase") return;
    // Pick up changes made on another device when this tab comes back into view.
    const onVisible = () => {
      if (document.visibilityState === "visible") void reload();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [reload, repo.mode]);

  const insert = useCallback<DataApi["insert"]>(
    async (table, row) => {
      const created = await repo.insert(table, row);
      setData((d) => ({ ...d, [table]: [...d[table].filter((r) => r.id !== created.id), created] }));
      return created;
    },
    [repo],
  );

  const update = useCallback<DataApi["update"]>(
    async (table, id, patch) => {
      const updated = await repo.update(table, id, patch);
      setData((d) => ({ ...d, [table]: d[table].map((r) => (r.id === id ? updated : r)) }));
      return updated;
    },
    [repo],
  );

  const remove = useCallback<DataApi["remove"]>(
    async (table, id) => {
      await repo.remove(table, id);
      setData((d) => {
        const next = { ...d, [table]: (d[table] as { id: string }[]).filter((r) => r.id !== id) } as DataState;
        if (table === "habits") next.habit_logs = d.habit_logs.filter((l) => l.habit_id !== id);
        return next;
      });
    },
    [repo],
  );

  const value = useMemo<DataApi>(
    () => ({ data, status, error, mode: repo.mode, reload, insert, update, remove }),
    [data, status, error, repo.mode, reload, insert, update, remove],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useData(): DataApi {
  const v = useContext(Ctx);
  if (!v) throw new Error("useData must be used inside <DataProvider>");
  return v;
}
