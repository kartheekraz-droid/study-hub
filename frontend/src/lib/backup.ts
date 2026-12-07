import { isValidISODate } from "./dates";
import { TABLE_NAMES, type TableName, type Tables } from "./types";

export interface Backup {
  app: "study-hub";
  version: 1;
  exported_at: string;
  data: { [K in TableName]: Tables[K][] };
}

const s = (v: unknown, max = 10000) => (typeof v === "string" ? v.slice(0, max) : "");
const b = (v: unknown) => v === true;
const oneOf = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T =>
  allowed.includes(v as T) ? (v as T) : fallback;
const ts = (v: unknown) => (typeof v === "string" && !Number.isNaN(Date.parse(v)) ? v : new Date().toISOString());
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Validate + normalize one imported row; returns null for rows that can't be repaired. */
export function sanitizeRow<K extends TableName>(table: K, raw: unknown): Tables[K] | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== "string" || !UUID.test(r.id)) return null;
  const base = { id: r.id, created_at: ts(r.created_at) };
  let row: unknown = null;
  switch (table) {
    case "tasks": {
      const title = s(r.title, 300).trim();
      if (!title) return null;
      row = {
        ...base,
        title,
        description: s(r.description),
        subject: s(r.subject, 120),
        kind: oneOf(r.kind, ["assignment", "homework", "exam", "project", "todo"] as const, "todo"),
        status: oneOf(r.status, ["todo", "in_progress", "completed"] as const, "todo"),
        priority: oneOf(r.priority, ["low", "medium", "high"] as const, "medium"),
        due_date: isValidISODate(r.due_date) ? r.due_date : null,
        completed_at: typeof r.completed_at === "string" && !Number.isNaN(Date.parse(r.completed_at)) ? r.completed_at : null,
      };
      break;
    }
    case "study_sessions": {
      const minutes = Math.round(Number(r.minutes));
      if (!Number.isFinite(minutes) || minutes < 1 || minutes > 1440 || !isValidISODate(r.date)) return null;
      row = { ...base, subject: s(r.subject, 120), minutes, date: r.date, note: s(r.note, 1000) };
      break;
    }
    case "habits": {
      const name = s(r.name, 120).trim();
      if (!name) return null;
      const color = typeof r.color === "string" && /^#[0-9a-f]{6}$/i.test(r.color) ? r.color : "#4f46e5";
      row = { ...base, name, emoji: s(r.emoji, 16) || "✅", color, archived: b(r.archived) };
      break;
    }
    case "habit_logs": {
      if (typeof r.habit_id !== "string" || !UUID.test(r.habit_id) || !isValidISODate(r.date)) return null;
      row = { ...base, habit_id: r.habit_id, date: r.date };
      break;
    }
    case "notes":
      row = {
        ...base,
        title: s(r.title, 300),
        content: s(r.content, 200000),
        subject: s(r.subject, 120),
        pinned: b(r.pinned),
        updated_at: ts(r.updated_at ?? r.created_at),
      };
      break;
    case "documents": {
      const outline = r.outline as Record<string, unknown> | undefined;
      if (!outline || typeof outline !== "object" || !Array.isArray(outline.sections)) return null;
      row = {
        ...base,
        title: s(r.title, 300) || "Untitled",
        topic: s(r.topic, 300),
        format: oneOf(r.format, ["pptx", "docx", "pdf"] as const, "pptx"),
        source: oneOf(r.source, ["ai", "offline"] as const, "offline"),
        outline,
      };
      break;
    }
  }
  return row as Tables[K] | null;
}

export function parseBackup(text: string): { backup: Backup; skipped: number } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("That file is not valid JSON.");
  }
  const p = parsed as Partial<Backup> | null;
  if (!p || p.app !== "study-hub" || typeof p.data !== "object" || p.data === null) {
    throw new Error("That file is not a Study Hub backup.");
  }
  let skipped = 0;
  const data = {} as Backup["data"];
  for (const table of TABLE_NAMES) {
    const rows: unknown = (p.data as Record<string, unknown>)[table];
    const clean: unknown[] = [];
    for (const raw of Array.isArray(rows) ? rows : []) {
      const row = sanitizeRow(table, raw);
      if (row) clean.push(row);
      else skipped += 1;
    }
    (data as Record<string, unknown[]>)[table] = clean;
  }
  // Drop logs whose habit isn't in the backup (they'd violate the foreign key).
  const habitIds = new Set(data.habits.map((h) => h.id));
  const before = data.habit_logs.length;
  data.habit_logs = data.habit_logs.filter((l) => habitIds.has(l.habit_id));
  skipped += before - data.habit_logs.length;
  return { backup: { app: "study-hub", version: 1, exported_at: ts(p.exported_at), data }, skipped };
}
