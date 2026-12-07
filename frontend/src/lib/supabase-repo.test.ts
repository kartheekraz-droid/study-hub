import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { SupabaseRepo } from "./store";

/** Minimal chainable fake of the supabase-js query builder. */
function fakeClient(result: (op: Record<string, unknown>) => { data: unknown; error: { message: string } | null }) {
  const log: Record<string, unknown>[] = [];
  const from = (table: string) => {
    const op: Record<string, unknown> = { table };
    const chain: Record<string, unknown> = {};
    const step = (name: string) => (...args: unknown[]) => {
      op[name] = args.length > 1 ? args : args[0];
      return chain;
    };
    for (const m of ["select", "insert", "update", "delete", "eq", "order", "range", "single"]) chain[m] = step(m);
    chain.then = (resolve: (v: unknown) => void) => {
      log.push(op);
      resolve(result(op));
    };
    return chain;
  };
  return { client: { from } as unknown as SupabaseClient, log };
}

describe("SupabaseRepo", () => {
  it("never sends user_id (the database fills it from the session)", async () => {
    const { client, log } = fakeClient((op) => ({ data: { id: "1", ...(op.insert as object) }, error: null }));
    const repo = new SupabaseRepo(client);
    await repo.insert("notes", { title: "a", content: "", subject: "", pinned: false, updated_at: "x", user_id: "spoofed" } as never);
    expect(log[0]!.insert).not.toHaveProperty("user_id");
    await repo.update("notes", "1", { title: "b", user_id: "spoofed" } as never);
    expect(log[1]!.update).toEqual({ title: "b" });
    expect(log[1]!.eq).toEqual(["id", "1"]);
  });

  it("pages through more than 1000 rows", async () => {
    const rows = Array.from({ length: 2500 }, (_, i) => ({ id: String(i) }));
    const { client } = fakeClient((op) => {
      const [from, to] = op.range as [number, number];
      return { data: rows.slice(from, to + 1), error: null };
    });
    expect(await new SupabaseRepo(client).list("tasks")).toHaveLength(2500);
  });

  it("turns database errors into friendly messages", async () => {
    const { client } = fakeClient(() => ({ data: null, error: { message: 'relation "public.tasks" does not exist' } }));
    const repo = new SupabaseRepo(client);
    await expect(repo.remove("tasks", "1")).rejects.toThrow(/Run supabase\/schema.sql/);
    const dup = fakeClient(() => ({ data: null, error: { message: "duplicate key value violates unique constraint" } }));
    await expect(new SupabaseRepo(dup.client).insert("habit_logs", { habit_id: "h", date: "2026-01-01" })).rejects.toThrow("That item already exists.");
    const list = fakeClient(() => ({ data: null, error: { message: "JWT expired" } }));
    await expect(new SupabaseRepo(list.client).list("notes")).rejects.toThrow("JWT expired");
  });
});
