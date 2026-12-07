import type { SupabaseClient } from "@supabase/supabase-js";
import type { NewRow, TableName, Tables } from "./types";

/** Minimal CRUD surface the app needs; implemented by localStorage and Supabase. */
export interface Repo {
  readonly mode: "local" | "supabase";
  list<K extends TableName>(table: K): Promise<Tables[K][]>;
  insert<K extends TableName>(table: K, row: NewRow<Tables[K]> & { id?: string; created_at?: string }): Promise<Tables[K]>;
  update<K extends TableName>(table: K, id: string, patch: Partial<NewRow<Tables[K]>>): Promise<Tables[K]>;
  remove(table: TableName, id: string): Promise<void>;
}

/** UUID v4 that also works on plain-http LAN addresses, where crypto.randomUUID is unavailable. */
export function uuid(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === "function") {
    try {
      return c.randomUUID();
    } catch {
      /* insecure context: fall through */
    }
  }
  const bytes = new Uint8Array(16);
  if (c && typeof c.getRandomValues === "function") c.getRandomValues(bytes);
  else for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

const KEY_PREFIX = "studyhub:data:";

export class LocalRepo implements Repo {
  readonly mode = "local" as const;

  private read<K extends TableName>(table: K): Tables[K][] {
    try {
      const raw = localStorage.getItem(KEY_PREFIX + table);
      const parsed: unknown = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? (parsed as Tables[K][]) : [];
    } catch {
      return [];
    }
  }

  private write<K extends TableName>(table: K, rows: Tables[K][]): void {
    try {
      localStorage.setItem(KEY_PREFIX + table, JSON.stringify(rows));
    } catch (e) {
      throw new Error("Browser storage is full or blocked. Export your data and delete old items.", { cause: e });
    }
  }

  async list<K extends TableName>(table: K): Promise<Tables[K][]> {
    return this.read(table);
  }

  async insert<K extends TableName>(table: K, row: NewRow<Tables[K]> & { id?: string; created_at?: string }): Promise<Tables[K]> {
    const rows = this.read(table);
    const created = { ...row, id: row.id ?? uuid(), created_at: row.created_at ?? new Date().toISOString() } as unknown as Tables[K];
    if (rows.some((r) => r.id === created.id)) throw new Error("A row with this id already exists.");
    if (table === "habit_logs") {
      const log = created as Tables["habit_logs"];
      const logs = rows as Tables["habit_logs"][];
      if (logs.some((l) => l.habit_id === log.habit_id && l.date === log.date)) {
        throw new Error("This habit is already checked for that day.");
      }
    }
    this.write(table, [...rows, created]);
    return created;
  }

  async update<K extends TableName>(table: K, id: string, patch: Partial<NewRow<Tables[K]>>): Promise<Tables[K]> {
    const rows = this.read(table);
    const idx = rows.findIndex((r) => r.id === id);
    if (idx < 0) throw new Error("Item not found (it may have been deleted).");
    const updated = { ...rows[idx], ...patch, id } as Tables[K];
    rows[idx] = updated;
    this.write(table, rows);
    return updated;
  }

  async remove(table: TableName, id: string): Promise<void> {
    this.write(table, this.read(table).filter((r) => r.id !== id));
    if (table === "habits") {
      // mirror ON DELETE CASCADE
      this.write("habit_logs", this.read("habit_logs").filter((l) => l.habit_id !== id));
    }
  }
}

export class SupabaseRepo implements Repo {
  readonly mode = "supabase" as const;
  constructor(private readonly db: SupabaseClient) {}

  async list<K extends TableName>(table: K): Promise<Tables[K][]> {
    const all: Tables[K][] = [];
    const page = 1000;
    for (let from = 0; ; from += page) {
      const { data, error } = await this.db.from(table).select("*").order("created_at").range(from, from + page - 1);
      if (error) throw new Error(error.message);
      all.push(...((data ?? []) as Tables[K][]));
      if (!data || data.length < page) return all;
    }
  }

  async insert<K extends TableName>(table: K, row: NewRow<Tables[K]> & { id?: string; created_at?: string }): Promise<Tables[K]> {
    const { data, error } = await this.db.from(table).insert(stripUser(row) as never).select().single();
    if (error) throw new Error(friendly(error.message));
    return data as Tables[K];
  }

  async update<K extends TableName>(table: K, id: string, patch: Partial<NewRow<Tables[K]>>): Promise<Tables[K]> {
    const { data, error } = await this.db.from(table).update(stripUser(patch) as never).eq("id", id).select().single();
    if (error) throw new Error(friendly(error.message));
    return data as Tables[K];
  }

  async remove(table: TableName, id: string): Promise<void> {
    const { error } = await this.db.from(table).delete().eq("id", id);
    if (error) throw new Error(friendly(error.message));
  }
}

function stripUser<T extends object>(row: T): T {
  const copy = { ...row } as T & { user_id?: unknown };
  delete copy.user_id;
  return copy;
}

function friendly(message: string): string {
  if (/duplicate key/i.test(message)) return "That item already exists.";
  if (/row-level security/i.test(message)) return "Permission denied. Please sign in again.";
  if (/relation .* does not exist/i.test(message)) return "Database tables are missing. Run supabase/schema.sql in your Supabase project.";
  return message;
}
